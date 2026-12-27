//! Dungeon and Boss fight in the Rust brain (M3): the brain side of src/server/minis/dungeon.ts, statement for
//! statement: the run as the mode's block carries it (Dungeon.fromData: lives, the run's start, the loot, the end, each
//! hero's health; extraIn: the rooms cleared, each live ball's dash rest, every foe as it is now [id, kind, x, y, home
//! room, state, the charge's way], the heroes' health, the loot, the party's room), botTarget (where an ally goes:
//! loot, out of a charge's way, the foe near the party's nearest person, that person, the next room) and botKeys (a
//! strike at a foe close by with the dash ready, seen past the walls: shotReach). On a side-view map the extra's "g"
//! (FEATS brain-lava) carries the phase, the lava and Stoneback's health, end of state and attack, so Boss fight's
//! lavaKeys and perches() run here as the TypeScript's, statement for statement (botPrev, botPerch, botDrop and
//! botHopAt are the copy's own memory; the ground is the gravity block's, groundedNow); a room before "g" sends none of
//! it, and the copy plays phase 0 with no lava as before. brainStart is false (the run's start is the room's). sees() casts on a Rust room built on the map and never
//! stepped, as the TypeScript copy's world (walls, doors and button walls as made, movers at their start).
//! botTarget feeds decide's mode aim (s2.rs mode_aim: scope 1's route and drive top-down, gravitySteer on Boss fight's
//! side-view map), with the hazards pack's saws, platform and crumbling bridge (hazards.rs); s2_m3.rs plays says which
//! maps. The check (`tb-rooms brain-m3`) calls these on every logged call of the TypeScript's too.
use serde_json::Value;

use super::consts::{KEY_ACTION, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, TICK_RATE};
use super::jsnum::{hypot, max, min};
use super::view::{is_solid_char, FeatType};
use super::s2_m3::{live, MiniBase};
use super::world::{Phase, Room};

/// shared/minis/dungeon.ts FOES' kinds (their radius), FS_* states
const KINDS: [(&str, f64); 6] = [("grub", 0.4), ("spitter", 0.42), ("brute", 0.62), ("nest", 0.72), ("warden", 1.25), ("stoneback", 1.5)];
const STONEBACK: usize = 5;
const FS_WIND: f64 = 1.0;
const FS_CHARGE: f64 = 2.0;
const FS_STUN: f64 = 3.0;
/// DG.hero.hp
const HERO_HP: f64 = 100.0;

fn kind_of(k: &str) -> usize {
    KINDS.iter().position(|e| e.0 == k).unwrap_or(usize::MAX)
}
fn radius_of(k: usize) -> f64 {
    KINDS.get(k).map_or(f64::NAN, |e| e.1)
}

/// a foe as extraIn makes it (a place only)
#[derive(Clone, Debug)]
pub struct Foe {
    pub id: f64,
    pub k: usize,
    pub x: f64,
    pub y: f64,
    pub home: f64,
    pub s: f64,
    pub dx: Option<f64>,
    pub dy: f64,
    /// health, most, end of state and attack: Stoneback's from the extra's "g", else extraIn's 1, 1, 0, none
    pub hp: f64,
    pub mx: f64,
    pub su: f64,
    pub a: Option<String>,
}
/// a loot drop (DgLoot: its kind and place)
#[derive(Clone, Debug)]
pub struct Loot {
    pub heal: bool,
    pub x: f64,
    pub y: f64,
}

/// botTarget's answer: (x, y, direct)
pub type Aim = (f64, f64, bool);

/// dungeon.ts BOT_LAVA
const L_SOON: f64 = 0.4;
const L_ABOVE: f64 = 0.6;
const L_SIDE: f64 = 0.75;
const L_DASH_AT: f64 = 1.5;
const L_REACH: (f64, f64) = (2.0, 1.4);
const L_CLIMB: f64 = 7.0;
const L_HOP: f64 = 9.5;
const L_HOLD: f64 = 90.0;
const L_BRAVE: f64 = 0.5;
const L_DAZE_LEFT: f64 = 45.0;
/// constants.ts NIMBLE.run
const NIMBLE_RUN: f64 = 8.0;

/// a perch (perches()): a run of tiles to stand on, its top row, the button walls it is made of
#[derive(Clone, Debug)]
struct Perch {
    x0: f64,
    x1: f64,
    top: f64,
    bw: Vec<usize>,
}
/// the side-view arena (LAYOUTS' arena by the map's id): the floor row, the lava's final top
#[derive(Clone, Copy, Debug)]
struct ArenaDef {
    floor_y: i32,
    lava_y1: f64,
}

/// Dungeon of the brain's copy
pub struct Dg {
    pub base: MiniBase,
    gravity: bool,
    /// lay.rooms[i].start (LAYOUTS by the map's id, else the fallback's one room)
    starts: Vec<(f64, f64)>,
    loot: Vec<Loot>,
    end: bool,
    /// heroes (a Map by id: insertion order): hp, mx
    heroes: Vec<(u8, f64, f64)>,
    cleared: Vec<bool>,
    cur: f64,
    foes: Vec<Foe>,
    /// powerOf(body).dashCd as extraIn set it, by id
    dash: Vec<(u8, f64)>,
    /// the walls a shot meets (shotReach), a Rust room on the map never stepped
    arena: super::s2_mini_e::OwnRoom,
    /// lay.arena (mini-bossfight's), the phase and whether the lava is up, as the extra's "g" said
    arena_def: Option<ArenaDef>,
    phase: f64,
    lava: bool,
    /// bwallAt: each cell's button-wall feature indices (the map's order), by y * w + x
    bwall_at: Vec<(i64, Vec<usize>)>,
    perch_runs: Option<Vec<Perch>>,
    /// lavaKeys' memory by ball id (Maps: botPrev, botPerch {i, at}, botDrop {until, next}, botHopAt), and lavaSteered
    bot_prev: Vec<(u8, i64)>,
    bot_perch: Vec<(u8, (usize, f64))>,
    bot_drop: Vec<(u8, (f64, f64))>,
    bot_hop_at: Vec<(u8, f64)>,
    lava_steered: Vec<u8>,
}

fn get<T: Copy>(v: &[(u8, T)], id: u8) -> Option<T> {
    v.iter().find(|e| e.0 == id).map(|e| e.1)
}
fn set<T>(v: &mut Vec<(u8, T)>, id: u8, x: T) {
    match v.iter_mut().find(|e| e.0 == id) {
        Some(e) => e.1 = x,
        None => v.push((id, x)),
    }
}

/// whether this map's game is Dungeon or Boss fight (a mini-game's map with Reach the goal's setting too: goal.ts goalOn
/// reads a flag map's only; brain-ports-e-s2)
pub fn is_dg(def: &Value) -> bool {
    def["mode"].as_str() == Some("mini") && matches!(def["mini"].as_str(), Some("dungeon") | Some("bossfight")) && !super::s2_modes::goal_on(def)
}

/// LAYOUTS' room starts by the map's id
fn starts_of(id: &str) -> Option<Vec<(f64, f64)>> {
    match id {
        "mini-dungeon" => Some(vec![(4.5, 35.5), (16.5, 35.5), (22.5, 26.5), (32.5, 19.5), (38.5, 30.5), (48.5, 35.5), (54.5, 26.5)]),
        "mini-bossfight" => Some(vec![(4.5, 21.4)]),
        _ => None,
    }
}

impl Dg {
    /// Dungeon as the copy's Room makes it: its layout (the map's, else fallback(): one room, the start on the first
    /// red spawn, else the first blue, else the middle)
    pub fn new(room: &Room) -> Dg {
        let m = &room.map;
        let starts = starts_of(m.def["id"].as_str().unwrap_or("")).unwrap_or_else(|| {
            let sp = m.spawns_of(1).and_then(|s| s.first().copied()).or_else(|| m.spawns_of(2).and_then(|s| s.first().copied()));
            vec![match sp {
                Some(f) => (m.features[f].cx, m.features[f].cy),
                None => (m.w as f64 / 2.0, m.h as f64 / 2.0),
            }]
        });
        let base: Value = {
            let mut b: Value = serde_json::from_str(include_str!("../../tests/room-base.json")).expect("room base");
            b["isPrivate"] = Value::Bool(true);
            b["settings"] = serde_json::json!({ "rules": room.rules.clone() });
            b
        };
        let arena = super::s2_mini_e::OwnRoom::from_map(&m.def, &base);
        let arena_def = (m.def["id"].as_str() == Some("mini-bossfight")).then_some(ArenaDef { floor_y: 22, lava_y1: 20.1 });
        let mut bwall_at: Vec<(i64, Vec<usize>)> = vec![];
        for f in &m.features {
            if f.kind == FeatType::Bwall {
                let k = f.y as i64 * m.w as i64 + f.x as i64;
                match bwall_at.iter_mut().find(|e| e.0 == k) {
                    Some(e) => e.1.push(f.i),
                    None => bwall_at.push((k, vec![f.i])),
                }
            }
        }
        Dg {
            base: MiniBase::default(),
            gravity: m.gravity != 0.0,
            cleared: vec![false; starts.len()],
            starts,
            loot: vec![],
            end: false,
            heroes: vec![],
            cur: 0.0,
            foes: vec![],
            dash: vec![],
            arena,
            arena_def,
            phase: 0.0,
            lava: false,
            bwall_at,
            perch_runs: None,
            bot_prev: vec![],
            bot_perch: vec![],
            bot_drop: vec![],
            bot_hop_at: vec![],
            lava_steered: vec![],
        }
    }

    /// Dungeon.setup (prepare): the run's fields fresh, every playing ball a hero
    fn setup(&mut self, room: &Room) {
        self.foes.clear();
        self.lava = false;
        self.phase = 0.0;
        self.loot.clear();
        self.cur = 0.0;
        self.cleared = vec![false; self.starts.len()];
        self.end = false;
        self.heroes.clear();
        for i in super::s2_m3::playing(room) {
            let id = room.players[i].id;
            if !self.heroes.iter().any(|h| h.0 == id) {
                self.heroes.push((id, HERO_HP, HERO_HP));
            }
        }
    }

    /// modeFromState: Mini.brainIn(s, x) (base, setup, fromData, extraIn)
    pub fn brain_in(&mut self, room: &Room, b: &Value) {
        let m = &b["s"];
        let r = self.base.brain_in(room.phase, m);
        if r.setup {
            self.setup(room);
        }
        let num = |v: &Value| v.as_f64().unwrap_or(f64::NAN);
        let loot_of = |v: &Value| -> Vec<Loot> { v.as_array().map_or(vec![], |a| a.iter().map(|l| Loot { heal: l["k"].as_str() == Some("heal"), x: num(&l["x"]), y: num(&l["y"]) }).collect()) };
        // (fromData)
        let g = &m["data"];
        if g.is_object() {
            self.loot = loot_of(&g["loot"]);
            self.end = g["end"].is_object();
            self.heroes.clear();
            // (Object.entries of the heroes: integer keys ascending)
            let mut hs: Vec<(u64, f64, f64)> = g["heroes"].as_object().map_or(vec![], |o| o.iter().filter_map(|(k, h)| Some((k.parse::<u64>().ok()?, num(&h["hp"]), num(&h["mx"])))).collect());
            hs.sort_by_key(|h| h.0);
            self.heroes = hs.into_iter().map(|(id, hp, mx)| (id as u8, hp, mx)).collect();
        }
        // (extraIn)
        let x = &b["x"];
        if x.is_null() {
            return;
        }
        self.cleared = x["c"].as_array().map_or(vec![], |a| a.iter().map(|v| v.as_bool() == Some(true)).collect());
        self.loot = loot_of(&x["l"]);
        let rest: Vec<(u64, f64)> = x["d"].as_array().map_or(vec![], |a| a.iter().filter_map(|r| Some((r[0].as_u64()?, num(&r[1])))).collect());
        self.dash = room.players.iter().filter(|p| p.body.is_some()).map(|p| (p.id, rest.iter().rev().find(|r| r.0 == p.id as u64).map_or(0.0, |r| r.1))).collect();
        for h in x["h"].as_array().into_iter().flatten() {
            let id = h[0].as_u64().unwrap_or(u64::MAX);
            if let Some(e) = self.heroes.iter_mut().find(|e| e.0 as u64 == id) {
                e.1 = num(&h[1]);
                e.2 = num(&h[2]);
            }
        }
        self.cur = x["r"].as_f64().unwrap_or(0.0);
        self.foes = x["f"]
            .as_array()
            .map_or(vec![], |a| {
                a.iter()
                    .map(|f| Foe { id: num(&f[0]), k: kind_of(f[1].as_str().unwrap_or("")), x: num(&f[2]), y: num(&f[3]), home: num(&f[4]), s: num(&f[5]), dx: f[6].as_f64(), dy: if f[6].is_null() { 0.0 } else { f[7].as_f64().unwrap_or(0.0) }, hp: 1.0, mx: 1.0, su: 0.0, a: None })
                    .collect()
            });
        // (the side-view arena's phase, lava and boss, when the room sends them: an older room's copy keeps phase 0, no
        // lava)
        let g = &x["g"];
        self.phase = g["p"].as_f64().unwrap_or(0.0);
        self.lava = g["v"].is_object();
        let b = &g["b"];
        if let Some(bid) = b[0].as_f64() {
            if let Some(bf) = self.foes.iter_mut().find(|f| f.id == bid) {
                bf.hp = num(&b[1]);
                bf.mx = num(&b[2]);
                bf.su = num(&b[3]);
                if let Some(a) = b[4].as_str() {
                    bf.a = Some(a.to_string());
                }
            }
        }
    }

    /// spawnAt's start: the party room's (lay.rooms[cur], else the first) while the run is on, None off (the room's own
    /// pick, with its draws)
    pub fn spawn_start(&self) -> Option<(f64, f64)> {
        if !self.base.on {
            return None;
        }
        let ci = self.cur as usize;
        self.starts.get(ci).filter(|_| self.cur >= 0.0 && self.cur.fract() == 0.0).or(self.starts.first()).copied()
    }

    /// botSpace(p): this bot's keys this tick came from lavaKeys (botPowers leaves its Space alone)
    pub fn bot_space(&self, id: u8) -> bool {
        self.lava_steered.contains(&id)
    }

    /// perches(): runs of wall tiles with open space over them (not the pit's floor or sides), and the button-wall
    /// platforms (solid only while shut); cached
    fn perches(&mut self, room: &Room) -> &Vec<Perch> {
        if self.perch_runs.is_none() {
            let m = &room.map;
            let w = m.w as i64;
            let floor = self.arena_def.map_or(m.h - 1, |a| a.floor_y) as i64;
            let bw_of = |k: i64| self.bwall_at.iter().find(|e| e.0 == k).map(|e| &e.1);
            let mut out: Vec<Perch> = vec![];
            for y in 2..floor {
                let mut run: Option<Perch> = None;
                for x in 1..w - 1 {
                    let k = y * w + x;
                    let bw = bw_of(k);
                    let open = !is_solid_char(m.grid[(y - 1) as usize][x as usize]) && bw_of(k - w).is_none();
                    let kind = if !open {
                        0
                    } else if bw.is_some() {
                        2
                    } else if is_solid_char(m.grid[y as usize][x as usize]) {
                        1
                    } else {
                        0
                    };
                    if let Some(r) = run.as_mut() {
                        if kind != 0 && kind == (if r.bw.is_empty() { 1 } else { 2 }) && x as f64 == r.x1 + 1.0 {
                            r.x1 = x as f64;
                            if let Some(b) = bw {
                                r.bw.extend(b.iter().copied());
                            }
                            continue;
                        }
                    }
                    if let Some(r) = run.take() {
                        out.push(r);
                    }
                    run = if kind != 0 { Some(Perch { x0: x as f64, x1: x as f64, top: y as f64, bw: bw.cloned().unwrap_or_default() }) } else { None };
                }
                if let Some(r) = run {
                    out.push(r);
                }
            }
            self.perch_runs = Some(out);
        }
        self.perch_runs.as_ref().unwrap()
    }

    /// lavaKeys(me): Stoneback's lava (dungeon.ts): from the moment it starts rising (and already when the boss is close
    /// to a third) bots stand on something above the lava line: walk beside a perch, jump, dash up near the top of the
    /// jump, drift onto it; from a perch drop onto the boss's back as it passes. None: undefined (the usual play).
    /// `ground`: groundedNow (the gravity block's word)
    fn lava_keys(&mut self, room: &Room, me: usize, ground: bool) -> Option<i64> {
        let ar = self.arena_def?;
        let b = self.foes.iter().find(|f| f.k == STONEBACK)?.clone();
        let p = &room.players[me];
        let body = p.body.as_ref()?;
        let id = p.id;
        let soon = !self.lava && self.phase == 1.0 && b.hp / b.mx < L_SOON;
        if !self.lava && !soon {
            return None;
        }
        let t = room.tick as f64;
        let w = room.map.w as f64;
        // (dazed, it's worth going down for: before the lava, or in it with health to spare and the daze not about to end)
        let h = self.heroes.iter().find(|e| e.0 == id).copied();
        if b.s == FS_STUN && (soon || (h.is_some_and(|h| h.1 > h.2 * L_BRAVE) && b.su - t > L_DAZE_LEFT)) {
            return None;
        }
        let (q, v, rr, bq) = ((body.x, body.y), (body.vx, body.vy), body.radius, (b.x, b.y));
        let prev = get(&self.bot_prev, id).unwrap_or(0);
        let dash_cd = self.dash_of(id);
        let feat = &room.feat;
        let shut = |pc: &Perch| pc.bw.iter().all(|&i| feat.get(i).map_or(1, |f| f.s) != 0);
        // (perch, its index in perches())
        let all: Vec<(Perch, usize)> = self.perches(room).iter().cloned().enumerate().map(|(i, pc)| (pc, i)).filter(|(pc, _)| pc.top <= ar.lava_y1 - L_ABOVE && shut(pc)).collect();
        if all.is_empty() {
            return None;
        }
        let mid = |pc: &Perch| (pc.x0 + pc.x1 + 1.0) / 2.0;
        let takeoff = |pc: &Perch| {
            let (l, r) = (pc.x0 - L_SIDE, pc.x1 + 1.0 + L_SIDE);
            let (lok, rok) = (l > 1.5, r < w - 1.5);
            if !rok || (lok && (q.0 - l).abs() < (q.0 - r).abs()) {
                l
            } else {
                r
            }
        };
        let a = b.a.as_deref();
        let boss_ok = b.s != FS_CHARGE && !(b.s == FS_WIND && a == Some("charge")) && a != Some("air");
        let window = |pc: &Perch| {
            let (l, r) = (pc.x0, pc.x1 + 1.0);
            let (out, inn) = L_REACH;
            boss_ok && bq.1 > pc.top && ((bq.0 > l - out && bq.0 < l + inn) || (bq.0 < r + out && bq.0 > r - inn))
        };
        let mates = |perch: &[(u8, (usize, f64))], i: usize| perch.iter().filter(|(pid, wv)| *pid != id && wv.0 == i && t - wv.1 < L_HOLD).count() as f64;
        let mut keys = 0i64;
        let steer = |keys: &mut i64, x: f64| {
            if (x - q.0).abs() < 0.15 && v.0.abs() < 1.0 {
                return;
            }
            let want = max(-1.0, min(1.0, (x - q.0) / 1.2)) * NIMBLE_RUN;
            if want - v.0 > 0.6 {
                *keys |= KEY_RIGHT;
            } else if want - v.0 < -0.6 {
                *keys |= KEY_LEFT;
            }
        };
        // (standing on one already: resting on it, whatever the contacts say this tick)
        let on: Option<(Perch, usize)> = if ground || v.1.abs() < 1.0 { all.iter().find(|(pc, _)| q.0 > pc.x0 - 0.3 && q.0 < pc.x1 + 1.3 && (q.1 + rr - pc.top).abs() < 0.3).cloned() } else { None };
        // (dropping onto its back: toward it until the bounce, or a little while)
        let mut drop = get(&self.bot_drop, id);
        if let (Some(d), Some((onp, _))) = (drop.as_mut(), on.as_ref()) {
            if t < d.0 && !window(onp) {
                d.0 = t;
                set(&mut self.bot_drop, id, *d);
            }
        }
        if let Some(d) = drop {
            if t < d.0 && v.1 > -4.0 {
                match &on {
                    None => steer(&mut keys, bq.0),
                    // (still on the perch: walk off its edge on the boss's side)
                    Some((onp, _)) => steer(&mut keys, if bq.0 < mid(onp) { min(bq.0, onp.x0 - 0.6) } else { max(bq.0, onp.x1 + 1.6) }),
                }
                return Some(keys);
            }
        }
        if let Some((onp, oni)) = &on {
            let was = get(&self.bot_perch, id);
            let goal = match was {
                Some(wv) if wv.0 != *oni && t - wv.1 < L_HOLD => all.iter().find(|(_, i)| *i == wv.0).cloned(),
                _ => None,
            };
            if window(onp) && t >= drop.map_or(0.0, |d| d.1) {
                set(&mut self.bot_drop, id, (t + 50.0, t + 2.0 * TICK_RATE as f64));
                set(&mut self.bot_perch, id, (*oni, t));
                // (off the edge on its side, then onto it)
                steer(&mut keys, if bq.0 < mid(onp) { min(bq.0, onp.x0 - 0.6) } else { max(bq.0, onp.x1 + 1.6) });
                return Some(keys);
            }
            // (a running hop over to a perch at about our height a jump away, when the boss is clearly nearer that one
            // and nobody's there, not too often)
            let gap = |o: &Perch| min((o.x0 - onp.x1 - 1.0).abs(), (onp.x0 - o.x1 - 1.0).abs());
            let hop_ok = |o: &Perch, oi: usize| oi != *oni && o.top >= onp.top - 1.5 && o.top <= onp.top + 1.5 && gap(o) <= L_HOP;
            let near = |o: &Perch| (bq.0 - mid(o)).abs() - (o.x1 + 1.0 - o.x0) / 2.0;
            let mut hop_to = goal.filter(|(o, oi)| hop_ok(o, *oi));
            if hop_to.is_none() && !window(onp) && boss_ok && t >= get(&self.bot_hop_at, id).unwrap_or(0.0) && (room.tick % 15) == (id as i64 % 15) {
                hop_to = all.iter().find(|(o, oi)| hop_ok(o, *oi) && mates(&self.bot_perch, *oi) == 0.0 && near(o) + 3.0 < near(onp)).cloned();
                if hop_to.is_some() {
                    set(&mut self.bot_hop_at, id, t + 3.0 * TICK_RATE as f64);
                }
            }
            if let Some((ht, hi)) = hop_to {
                set(&mut self.bot_perch, id, (hi, t));
                let right = mid(&ht) > q.0;
                let edge = if right { onp.x1 + 1.0 } else { onp.x0 };
                steer(&mut keys, if right { edge + 2.0 } else { edge - 2.0 });
                if (q.0 - edge).abs() < 0.6 && prev & KEY_UP == 0 {
                    keys |= KEY_UP;
                }
                return Some(keys);
            }
            set(&mut self.bot_perch, id, (*oni, t));
            steer(&mut keys, max(onp.x0 + 0.8, min(onp.x1 + 0.2, q.0)));
            return Some(keys);
        }
        // (the perch: the one picked a little while ago, no changing course in the air, else the cheapest)
        let held = get(&self.bot_perch, id);
        let mut pp: Option<(Perch, usize)> = match held {
            Some(hv) if t - hv.1 < L_HOLD || !ground => all.iter().find(|(_, i)| *i == hv.0).cloned(),
            _ => None,
        };
        if pp.is_none() {
            let mut best = f64::INFINITY;
            let back = bq.1 - radius_of(STONEBACK);
            for (o, oi) in &all {
                let c = (takeoff(o) - q.0).abs() + 0.3 * (mid(o) - bq.0).abs() + 0.6 * (o.top - (back - 1.0)).abs() + 3.0 * mates(&self.bot_perch, *oi) + if o.top < q.1 - L_CLIMB { 30.0 } else { 0.0 };
                if c < best {
                    best = c;
                    pp = Some((o.clone(), *oi));
                }
            }
            let (_, pi) = pp.as_ref()?;
            set(&mut self.bot_perch, id, (*pi, t));
        }
        let (pc, _) = pp?;
        let top = pc.top;
        let stand = top - rr;
        if q.1 < stand - 0.05 {
            // (above it: over it, and down; standing on an ally up there: off to the far side)
            let x = if ground { if q.0 < mid(&pc) { pc.x1 + 0.3 } else { pc.x0 + 0.7 } } else { max(pc.x0 + 0.7, min(pc.x1 + 0.3, q.0)) };
            steer(&mut keys, x);
            if v.1 < 0.0 && prev & KEY_UP != 0 {
                keys |= KEY_UP;
            }
            return Some(keys);
        }
        let tx = takeoff(&pc);
        if ground && v.1 > -1.0 {
            // (right beside it: jump, a fresh press, else get there)
            if (q.0 - tx).abs() < 0.2 && v.0.abs() < 2.5 {
                return Some(if prev & KEY_UP != 0 { 0 } else { KEY_UP });
            }
            steer(&mut keys, tx);
            return Some(keys);
        }
        // (in the air below it: hold the jump and keep beside it; near the top, if the jump won't clear it, dash straight
        // up, a fresh press)
        steer(&mut keys, tx);
        if v.1 < 0.0 {
            keys |= KEY_UP;
        }
        if v.1 > -L_DASH_AT && q.1 > stand + 0.1 && dash_cd == 0.0 && prev & KEY_ACTION == 0 {
            keys = KEY_UP | KEY_ACTION;
        }
        Some(keys)
    }

    /// powerOf(body).dashCd as the last extraIn set it
    fn dash_of(&self, id: u8) -> f64 {
        self.dash.iter().find(|d| d.0 == id).map_or(0.0, |d| d.1)
    }

    /// nearFoe(q, maxD, ok): the nearest foe by its edge
    fn near_foe(&self, q: (f64, f64), max_d: f64, ok: &dyn Fn(&Foe) -> bool) -> Option<usize> {
        let (mut best, mut bd) = (None, max_d);
        for (i, f) in self.foes.iter().enumerate() {
            if !ok(f) {
                continue;
            }
            let d = hypot(f.x - q.0, f.y - q.1) - radius_of(f.k);
            if d < bd {
                bd = d;
                best = Some(i);
            }
        }
        best
    }

    /// sees(a, b): a shot from a reaches b past the walls
    fn sees(&mut self, a: (f64, f64), b: (f64, f64)) -> bool {
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let dd = hypot(dx, dy);
        if dd < 0.01 {
            return true;
        }
        shot_reach(&mut self.arena.sim, a.0, a.1, dx / dd, dy / dd, 0.2, dd + 0.5) >= dd - 0.6
    }

    /// Dungeon.botTarget(me): None is undefined (no body), Some(None) null (hold still)
    pub fn bot_target(&self, room: &Room, me: usize) -> Option<Option<Aim>> {
        let p = &room.players[me];
        let b = p.body.as_ref()?;
        if !self.base.on || room.phase == Phase::Countdown || self.end {
            return Some(None);
        }
        let q = (b.x, b.y);
        let h = self.heroes.iter().find(|e| e.0 == p.id);
        // (something good lying near: get it, a heal only when hurt)
        for l in &self.loot {
            if hypot(l.x - q.0, l.y - q.1) > 5.0 {
                continue;
            }
            if l.heal && h.is_some_and(|h| h.1 > h.2 * 0.7) {
                continue;
            }
            return Some(Some((l.x, l.y, true)));
        }
        if self.gravity {
            let Some(bf) = self.foes.iter().find(|f| f.k == STONEBACK) else { return Some(None) };
            let r = radius_of(STONEBACK);
            if bf.s == FS_STUN {
                return Some(Some((bf.x + if q.0 < bf.x { -r - 0.4 } else { r + 0.4 }, bf.y, false)));
            }
            // (the attack's name from the extra's "g": none from a room before it, so a wind-up is never a charge's there)
            if bf.s == FS_CHARGE || (bf.s == FS_WIND && bf.a.as_deref() == Some("charge")) {
                return Some(Some((if q.0 < bf.x { 2.5 } else { room.map.w as f64 - 2.5 }, 15.0, false)));
            }
            return Some(Some((bf.x, bf.y - r - 1.0, false)));
        }
        // (a charge winding up toward us: step aside)
        for f in &self.foes {
            if (f.s != FS_WIND && f.s != FS_CHARGE) || f.dx.is_none() {
                continue;
            }
            let fdx = f.dx.unwrap();
            let (rx, ry) = (q.0 - f.x, q.1 - f.y);
            let along = rx * fdx + ry * f.dy;
            let off = rx * f.dy - ry * fdx;
            if along > 0.0 && along < 9.0 && off.abs() < 1.6 {
                let s = if off >= 0.0 { 1.0 } else { -1.0 };
                return Some(Some((q.0 + f.dy * s * 2.5, q.1 - fdx * s * 2.5, true)));
            }
        }
        // (they stay with the party: the nearest person's foes, else that person; none in: room by room)
        let dist2 = |i: usize| {
            let a = room.players[i].body.as_ref().unwrap();
            (a.x - q.0) * (a.x - q.0) + (a.y - q.1) * (a.y - q.1)
        };
        let mut humans: Vec<usize> = live(room).filter(|&i| !room.players[i].is_bot()).collect();
        // (Array.sort, stable: the comparator's sign as V8's TimSort reads it)
        humans.sort_by(|&a, &b| {
            let d = dist2(a) - dist2(b);
            if d < 0.0 {
                std::cmp::Ordering::Less
            } else if d > 0.0 {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        });
        let hq = humans.first().map(|&i| {
            let a = room.players[i].body.as_ref().unwrap();
            (a.x, a.y)
        });
        let cur = self.cur;
        let f = self.near_foe(q, 14.0, &|o: &Foe| hypot(o.x - q.0, o.y - q.1) < 5.0 || hq.is_some_and(|h| hypot(o.x - h.0, o.y - h.1) < 9.0) || (hq.is_none() && o.home == cur));
        if let Some(h) = hq {
            if hypot(h.0 - q.0, h.1 - q.1) > 11.0 {
                return Some(Some((h.0, h.1, false)));
            }
        }
        if let Some(fi) = f {
            let fo = &self.foes[fi];
            return Some(Some((fo.x, fo.y, hypot(fo.x - q.0, fo.y - q.1) < 4.0)));
        }
        if let Some(h) = hq {
            return Some(if hypot(h.0 - q.0, h.1 - q.1) > 2.5 { Some((h.0, h.1, false)) } else { None });
        }
        let ci = cur as usize;
        if self.cleared.get(ci).copied().unwrap_or(false) {
            if let Some(&n) = self.starts.get(ci + 1) {
                return Some(Some((n.0, n.1, false)));
            }
        }
        let s = self.starts.get(ci).copied().unwrap_or((f64::NAN, f64::NAN));
        Some(Some((s.0, s.1, false)))
    }

    /// Dungeon.botKeys(me): None is undefined (decide goes on, with botTarget's aim); a strike at a foe close by with
    /// the dash ready and in sight (keysFor its way, Space); on the side-view arena with the lava up or about to be,
    /// lavaKeys. `ground`: groundedNow for this ball (the gravity block's word)
    pub fn bot_keys(&mut self, room: &Room, me: usize, ground: bool) -> Option<i64> {
        let p = &room.players[me];
        let b = p.body.as_ref()?;
        let counting = matches!(room.phase, Phase::Playing | Phase::Overtime);
        if !self.base.on || !counting || self.end {
            return None;
        }
        if self.gravity {
            let id = p.id;
            let k = self.lava_keys(room, me, ground);
            set(&mut self.bot_prev, id, k.unwrap_or(0));
            if k.is_some() {
                if !self.lava_steered.contains(&id) {
                    self.lava_steered.push(id);
                }
            } else {
                self.lava_steered.retain(|&x| x != id);
            }
            if k.is_some() {
                return k;
            }
        }
        let q = (b.x, b.y);
        let f = self.near_foe(q, 1.5, &|o: &Foe| o.k != STONEBACK || o.s == FS_STUN)?;
        if self.dash_of(p.id) > 0.0 || b.pw.action {
            return None;
        }
        let fq = (self.foes[f].x, self.foes[f].y);
        if !self.sees(q, fq) {
            return None;
        }
        let d = {
            let h = hypot(fq.0 - q.0, fq.1 - q.1);
            if h == 0.0 || h.is_nan() {
                1.0
            } else {
                h
            }
        };
        Some(keys_for((fq.0 - q.0) / d, if self.gravity { 0.0 } else { (fq.1 - q.1) / d }) | KEY_ACTION)
    }

}

/// Dungeon.spawnAt (Room.pickSpawn, no draw): the first of the start and a few spots beside it a ball fits in
/// (hooks.open, other balls counted), else the start; on the side-view map along the floor only
pub fn spawn_at(room: &Room, me: usize, st: (f64, f64)) -> (f64, f64) {
    const OFFS: [(f64, f64); 11] = [(0.0, 0.0), (1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0), (1.0, 1.0), (-1.0, 1.0), (1.0, -1.0), (-1.0, -1.0), (2.0, 0.0), (-2.0, 0.0)];
    let gravity = room.map.gravity != 0.0;
    for (ox, oy) in OFFS {
        let (x, y) = (st.0 + ox * if gravity { 1.1 } else { 0.95 }, st.1 + if gravity { 0.0 } else { oy * 0.95 });
        if room.spawn_clear(Some(me), x, y, true, super::consts::PHYS.ball_radius, false, 0) {
            return (x, y);
        }
    }
    st
}

/// dungeon.ts keysFor: the keys for a way (8 ways)
fn keys_for(ux: f64, uy: f64) -> i64 {
    let mut k = 0;
    if ux > 0.38 {
        k |= KEY_RIGHT;
    } else if ux < -0.38 {
        k |= KEY_LEFT;
    }
    if uy > 0.38 {
        k |= KEY_DOWN;
    } else if uy < -0.38 {
        k |= KEY_UP;
    }
    k
}

/// shotReach's rayCast callback (shared/minis/dungeon.ts): wall fixtures (sim.rs cat_wall), sensors passed, the
/// nearest fraction times the length
struct WallRay {
    sim: *const crate::sim::Sim,
    best: f64,
    len: f64,
}
impl crate::tb2::Hooks for WallRay {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        crate::tb2::PS_ENABLE
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, s: i32, _px: f32, _py: f32, _nx: f32, _ny: f32, fr: f32) -> f32 {
        let sim = unsafe { &*self.sim };
        if !sim.cat_wall(s) {
            return -1.0;
        }
        self.best = self.best.min(fr as f64 * self.len);
        fr
    }
    fn query(&mut self, _s: i32) -> bool {
        true
    }
}
/// shotReach(world, x, y, dx, dy, r, len) on the arena's walls (the thread's tb2 hooks put back after: a room may be
/// mid-step on this thread)
fn shot_reach(sim: &mut crate::sim::Sim, x: f64, y: f64, dx: f64, dy: f64, r: f64, len: f64) -> f64 {
    let was = crate::tb2::hooks_now();
    let (x1, y1) = (x + dx * len, y + dy * len);
    let mut ray = WallRay { sim: sim as *const crate::sim::Sim, best: len, len };
    let me: *mut WallRay = &mut ray;
    crate::tb2::set_hooks(me as *mut dyn crate::tb2::Hooks);
    unsafe { crate::tb2::tb_world_raycast(sim.w, x as f32, y as f32, (x1 - x) as f32, (y1 - y) as f32, -1, -1) };
    let reach = unsafe { std::ptr::read_volatile(&(*me).best) };
    crate::tb2::hooks_put(was);
    crate::tb2::rethrow();
    super::jsnum::max(0.0, reach - r - 0.02)
}
