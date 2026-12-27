//! Abilities (shared/abilities.ts, abilitySets.ts; server/abilities.ts): every ball in a game gets one or more, on the
//! ability keys (KEY_AB1, KEY_AB2, KEY_AB3). The game's set: abilityCfg (the host's rule, else the map's own; Knockout
//! and Heavyweights have theirs, public games too). Here: the set, the keys, Grapple (a rope to the wall the pointer or
//! the nearest wall in reach, reeled in or on the keys, on its meter with the snap a big hit gives it), Heavy (held, or
//! on Knockout's meter: the ball's fixture made heavy as the Heavy powerup's, powers.rs fit_ball), Thrusters (the move
//! keys fire the left and right thrusters along the ball's heading; on gravity maps from feel 2 the keys say where the
//! push goes, thrustfeel.rs), the game's ball bounce (bump), a popped ball's state
//! back to rest and the hit points' regain (abilityRopes), and the snapshot's ability block (abSnapBlock, 0xAB, cut per
//! viewer for Cloak). Arrows: arrows.rs. The input's aim (protocol.ts encodeInput's two aim bytes) rides in the seat's
//! keys above bit 16 (net.rs, lossy.rs) and is the ball's Pw.aim.
//! Bots: the bot brain adds their ability keys itself (abBotKeys after its think) and their aims come back on the keys'
//! tail (brain.rs aim_for: Pw.aim for the tick the keys are for, 0 for a bot it doesn't list); a room playing a mode
//! through the brain sends each live ball's AbState and the arrows in flight in the mode's block (ab_brain).
use super::{js_hypot, Room};
use crate::jsmath;
use crate::sim::DT;
use serde_json::Value;

pub const KEY_AB1: u32 = 32;
pub const KEY_AB2: u32 = 64;
pub const KEY_AB3: u32 = 2048;
pub const KEY_ABS: u32 = KEY_AB1 | KEY_AB2 | KEY_AB3;
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;
/// abilitySets.ts ABIL: the parts here
pub const THRUST_FUEL: f64 = 360.0;
pub const HEAVY_METER: f64 = 120.0;
const HEAVY_REFILL: u32 = 2;
const HEAVY_FALL: f64 = 0.9;
pub(crate) const GRAPPLE_METER: u32 = 180;
const GRAPPLE_RANGE: [f64; 3] = [6.0, 9.0, 13.0];
const GRAPPLE_MIN_LEN: f64 = 1.0;
const GRAPPLE_REEL_KEYS: f64 = 7.0;
const GRAPPLE_REEL_PULL: f64 = 5.0;
const GRAPPLE_BREAK_PAST: f64 = 3.0;
const GRAPPLE_REFILL: u32 = 2;
const GRAPPLE_REARM: u32 = 45;
const GRAPPLE_SNAP_DV: f64 = 3.5;
const GRAPPLE_SNAP_LOCK: u32 = 60;
const THRUST_EACH: f64 = 0.95;
const THRUST_TOP_DOWN: f64 = 7.0;
const THRUST_MAX: f64 = 13.0;
const THRUST_TORQUE: f64 = 9.0;
const THRUST_RIGHT: f64 = 11.0;
const THRUST_DAMP: f64 = 6.0;
const THRUST_DAMP_TD: f64 = 4.0;
const THRUST_MAX_TILT: f64 = 1.3;
pub(crate) const THRUST_REFILL_GROUND: f64 = 4.0;
pub(crate) const THRUST_REFILL_AIR: u32 = 4;
/// abilities.ts GM_EMPTY, GM_RELEASE: Grapple's meter ran dry (no rope until it's back to the rearm), no rope until the
/// key is let go
pub const GM_EMPTY: u32 = 1;
pub const GM_RELEASE: u32 = 2;
/// abilities.ts nearestHold's rays and the shortest rope it picks when there's a choice
const NEAR_RAYS: u32 = 32;
const NEAR_MIN: f64 = 1.4;
/// HW_BUMP, Knockout's bump
const HW_BUMP: f64 = 1.3;
const KNOCK_BUMP: f64 = 0.65;
/// abilitySets.ts AB_SETS (rule `abilities` 2.. is AB_SETS[v - 1]; MapDef.abilities.set its id)
const AB_SETS: [&[&str]; 9] = [&[], &["grapple"], &["heavy"], &["grapple", "heavy"], &["thrusters"], &["arrows"], &["grapple", "arrows"], &["heavy", "arrows"], &["thrusters", "arrows"]];
/// arrowAim.ts ARROW_FX, ARROW_HP_RULE_VALUES
const ARROW_FX: [&str; 3] = ["damage", "pop", "knock"];
const ARROW_HP_RULE: [f64; 7] = [0.0, 2.0, 3.0, 4.0, 5.0, 6.0, 8.0];

/// Math.fround
pub(crate) fn fround(v: f64) -> f64 {
    v as f32 as f64
}

/// abilitySets.ts AbCfg
#[derive(Clone, Debug, PartialEq)]
pub struct AbCfg {
    pub kinds: Vec<&'static str>,
    /// the key bit of Grapple, Heavy and Arrows (0: not in the set)
    pub grapple: u32,
    pub heavy: u32,
    pub arrows: u32,
    pub rope: f64,
    pub reel: u8,
    pub fuel: bool,
    pub deadly: bool,
    pub ffa: bool,
    /// Heavy on a meter of this many ticks (0: as long as you hold it)
    pub meter: f64,
    pub bump: f64,
    pub arrow_fx: Option<&'static str>,
    pub hp: f64,
}
impl AbCfg {
    pub fn thrusters(&self) -> bool {
        self.kinds.contains(&"thrusters")
    }
    /// arrowAim.ts arrowFxOf: the game's arrow effect, else Deadly arrows pop and anything else knocks
    pub fn fx(&self) -> &'static str {
        self.arrow_fx.unwrap_or(if self.deadly { "pop" } else { "knock" })
    }
}

/// abilities.ts AbState: a ball's ability state (newAb's values)
#[derive(Clone, Debug, PartialEq)]
pub struct AbState {
    pub k: u32,
    /// Grapple's rope: where it holds and its length
    pub hook: Option<(f64, f64, f64)>,
    pub hv: bool,
    pub th: f64,
    pub tw: f64,
    pub fuel: f64,
    pub thr: u32,
    pub chg: u32,
    pub cd: u32,
    pub dmg: u32,
    pub heal: u32,
    pub gm: u32,
    pub gl: u32,
    pub gf: u32,
    /// dmg and heal set (an arrow hit this ball in a game with hit points: abilities.ts sets them then, and newAb has
    /// neither, so the brain's copy of AbState has them only from then on)
    pub hit: bool,
}
impl Default for AbState {
    fn default() -> Self {
        AbState { k: 0, hook: None, hv: false, th: 0.0, tw: 0.0, fuel: THRUST_FUEL, thr: 0, chg: 0, cd: 0, dmg: 0, heal: 0, gm: GRAPPLE_METER, gl: 0, gf: 0, hit: false }
    }
}
impl AbState {
    /// the AbState object as JSON (modeBrain.ts modeBlockJson's rows: the room's own object, canonJson'd)
    pub fn to_json(&self) -> Value {
        let mut o = serde_json::json!({
            "k": self.k,
            "hook": self.hook.map_or(Value::Null, |(x, y, len)| serde_json::json!({ "x": x, "y": y, "len": len, "end": 9007199254740991u64 })),
            "hv": self.hv, "th": self.th, "tw": self.tw, "fuel": self.fuel, "thr": self.thr, "chg": self.chg, "cd": self.cd,
            "gm": self.gm, "gl": self.gl, "gf": self.gf,
        });
        if self.hit {
            o["dmg"] = self.dmg.into();
            o["heal"] = self.heal.into();
        }
        o
    }
}
impl AbState {
    /// gmBusy: the Grapple meter away from rest
    fn gm_busy(&self) -> bool {
        self.gm != GRAPPLE_METER || self.gl > 0 || self.gf != 0
    }
    /// at rest (abilityRopes resets a popped ball's state only when it isn't)
    fn busy(&self) -> bool {
        self.hook.is_some() || self.hv || self.th != 0.0 || self.tw != 0.0 || self.chg != 0 || self.cd != 0 || self.k != 0 || self.fuel != THRUST_FUEL || self.dmg != 0 || self.gm_busy()
    }
    /// grappleLocked: no new rope now (a snap's wait, or a dry meter not yet back to the rearm)
    fn locked(&self) -> bool {
        self.gl > 0 || self.gf & GM_EMPTY != 0
    }
}
fn rule(rules: &Value, k: &str, dflt: f64) -> f64 {
    rules[k].as_f64().unwrap_or(dflt)
}
/// abilitySets.ts arrowPick: the host's arrow effect and hit points, else the map's
fn arrow_pick(rules: &Value, map: &Value) -> (Option<&'static str>, f64) {
    let r = rule(rules, "abArrowFx", 0.0) as usize;
    let h = rule(rules, "abHp", 0.0) as usize;
    let fx = if r >= 1 { ARROW_FX.get(r - 1).copied() } else { map["fx"].as_str().and_then(|f| ARROW_FX.iter().copied().find(|x| *x == f)) };
    let hp = if h >= 1 { ARROW_HP_RULE.get(h).copied().unwrap_or(0.0) } else { map["hp"].as_f64().unwrap_or(0.0) };
    (fx, hp)
}
fn knock_set(ffa: bool) -> AbCfg {
    AbCfg { kinds: vec!["heavy", "grapple", "arrows"], grapple: KEY_AB2, heavy: KEY_AB1, arrows: KEY_AB3, rope: GRAPPLE_RANGE[1], reel: 2, fuel: false, deadly: false, ffa, meter: HEAVY_METER, bump: KNOCK_BUMP, arrow_fx: Some("knock"), hp: 0.0 }
}

/// abilitySets.ts abilityCfg with server/abilities.ts roomAbilityCfg's arguments: a room's abilities (None: none)
/// grapple-jump: whether a room plays it, from its phys: a server's has no grappleJump (on); the page sets it from
/// RoomInfo.gj (0 from a server before grapple-jump)
pub fn grapple_jump_of(ph: &Value) -> bool {
    ph["grappleJump"].as_f64().map_or(true, |v| v != 0.0)
}
pub fn ability_cfg(settings: &Value, def: &Value, is_private: bool) -> Option<AbCfg> {
    let none = Value::Null;
    let rules = if is_private { &settings["rules"] } else { &none };
    let mode = def["mode"].as_str().unwrap_or("");
    let mini = def["mini"].as_str().unwrap_or("");
    let set_id = def["abilities"]["set"].as_str().filter(|s| AB_SETS.iter().any(|k| k.join("+") == *s));
    let pick_rule = rule(rules, "abilities", 0.0);
    let knock = mode == "knock" || (mode == "mini" && mini == "knockout");
    // (abilitySets.ts: `!def.abilities?.set`, any name, a set it knows or not: a map naming one it doesn't know has no
    // abilities, not Knockout's or Heavyweights' own; rust-minimaps)
    let named = def["abilities"]["set"].as_str().map_or(false, |s| !s.is_empty());
    if knock && (!is_private || pick_rule == 0.0) && !named {
        let teams = mode == "knock" && is_private && rule(rules, "knockTeams", 0.0) != 0.0;
        if mode == "knock" && def["sumo"].as_bool() == Some(true) {
            return Some(AbCfg { kinds: vec!["heavy"], grapple: 0, heavy: KEY_AB1, arrows: 0, ..knock_set(!teams) });
        }
        let mut c = knock_set(!teams);
        if is_private {
            let (fx, hp) = arrow_pick(rules, &none);
            if let Some(f) = fx {
                c.arrow_fx = Some(f);
                c.deadly = f == "pop";
            }
            if hp != 0.0 {
                c.hp = hp;
            }
        }
        return Some(c);
    }
    if mode == "mini" && mini == "heavyweights" && (!is_private || pick_rule == 0.0) && !named {
        let ffa = !(is_private && rule(rules, "hwTeams", 0.0) != 0.0);
        return Some(AbCfg { kinds: vec!["heavy"], grapple: 0, heavy: KEY_AB1, arrows: 0, bump: HW_BUMP, ..knock_set(ffa) });
    }
    if !is_private && !knock {
        return None;
    }
    let v = if is_private { pick_rule } else { 0.0 } as usize;
    let kinds: Vec<&'static str> = if v == 1 { vec![] } else if v >= 2 { AB_SETS.get(v - 1).map_or(vec![], |k| k.to_vec()) } else { set_id.and_then(|s| AB_SETS.iter().find(|k| k.join("+") == s)).map_or(vec![], |k| k.to_vec()) };
    if kinds.is_empty() {
        return None;
    }
    let keyed: Vec<&str> = ["grapple", "arrows", "heavy"].into_iter().filter(|k| kinds.contains(k)).collect();
    let slot = |k: &str| keyed.iter().position(|x| *x == k).map_or(0, |i| if i > 0 { KEY_AB2 } else { KEY_AB1 });
    let map_ab = &def["abilities"];
    let pick = |k: &str, m: bool| match rule(rules, k, 0.0) as i64 {
        2 => true,
        1 => false,
        _ => m,
    };
    let (afx, ahp) = arrow_pick(rules, map_ab);
    let dr = rule(rules, "abDeadly", 0.0) as i64;
    let fx = if rule(rules, "abArrowFx", 0.0) != 0.0 { afx } else if dr == 2 { Some("pop") } else if dr == 1 && afx == Some("pop") { None } else { afx };
    let ffa_rule = is_private && rule(rules, "ffa", 0.0) != 0.0;
    // (minis/index.ts MINI_BY_ID[..].teams, mini.rs GAMES: Juggernaut is for everyone, its arrows hit anyone; the old
    // list here had it as a team game; rust-minimaps)
    let teams_mini = if mode == "mini" { super::mini::teams(mini) } else { true };
    Some(AbCfg {
        grapple: slot("grapple"),
        heavy: slot("heavy"),
        arrows: slot("arrows"),
        kinds,
        rope: GRAPPLE_RANGE.get(rule(rules, "abRope", 1.0) as usize).copied().unwrap_or(GRAPPLE_RANGE[1]),
        reel: rule(rules, "abReel", 1.0) as u8,
        fuel: pick("abFuel", map_ab["fuel"].as_bool() == Some(true)),
        deadly: match fx { Some(f) => f == "pop", None => pick("abDeadly", map_ab["deadly"].as_bool() == Some(true)) },
        ffa: ffa_rule || !teams_mini,
        meter: 0.0,
        bump: 0.0,
        arrow_fx: fx,
        hp: ahp,
    })
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// server/abilities.ts syncAbilities, each tick before the inputs: the game's abilities and their bump (none any
    /// more: the arrows in flight go, setAbilities)
    pub(crate) fn sync_abilities(&mut self) {
        let c = ability_cfg(&self.settings, &self.map_def, self.is_private);
        self.sim.world_bounce = c.as_ref().map_or(0.0, |c| c.bump);
        if c.is_none() && self.pz.ab.is_some() {
            self.pz.abw.arrows.clear();
        }
        self.pz.ab = c;
    }
    /// the world's gravity down (gravity.rs; 0 top-down)
    pub(crate) fn world_g(&self) -> f64 {
        self.grav.as_ref().map_or(0.0, |g| g.g)
    }
    /// abilities.ts aimDir: the way an aimed ability goes: the input's aim, else the keys, else the way the ball rolls,
    /// else `dflt`
    pub(crate) fn aim_dir(&self, i: usize, keys: u32, aim: u32, dflt: Option<(f64, f64)>) -> Option<(f64, f64)> {
        if aim > 0 {
            let a = ((aim as f64 - 1.0) / 4096.0) * std::f64::consts::PI * 2.0;
            return Some((jsmath::cos(a), jsmath::sin(a)));
        }
        let ux = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
        let uy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
        if ux != 0.0 || uy != 0.0 {
            let l = js_hypot(ux, uy);
            return Some((ux / l, uy / l));
        }
        let b = self.sim.body(self.players[i].h);
        let l = js_hypot(b.vx, b.vy);
        if l > 0.3 {
            return Some((b.vx / l, b.vy / l));
        }
        dflt
    }
    /// abilities.ts nearestHold: the way to the nearest wall a rope holds within reach, from 32 rays round the ball (not
    /// one hugging it unless that's all there is; on a gravity map never one below)
    fn nearest_hold(&mut self, x: f64, y: f64, reach: f64, gravity: bool) -> Option<(f64, f64)> {
        let (mut best, mut bd, mut close, mut cd) = (None, f64::INFINITY, None, f64::INFINITY);
        for i in 0..NEAR_RAYS {
            let a = (i as f64 / NEAR_RAYS as f64) * std::f64::consts::PI * 2.0;
            let (dx, dy) = (jsmath::cos(a), jsmath::sin(a));
            if gravity && dy > 0.2 {
                continue;
            }
            let Some((hx, hy)) = self.sim.hook_cast(x, y, x + dx * reach, y + dy * reach) else { continue };
            let d = js_hypot(hx - x, hy - y);
            if d >= NEAR_MIN && d < bd {
                best = Some((dx, dy));
                bd = d;
            }
            if d < cd {
                close = Some((dx, dy));
                cd = d;
            }
        }
        best.or(close)
    }
    /// abilities.ts abilityInput: the ability keys held; Grapple's rope (fired, reeled, on its meter), Heavy while its
    /// key is held (on Knockout's meter: drained while held, refilled while up; the fixture made again when it turns),
    /// Thrusters (the move keys fire them), Arrows (arrows.rs). Returns the keys the rest of the input sees (Thrusters
    /// take the move keys)
    pub(crate) fn ability_input(&mut self, i: usize, keys: u32, stunned: bool) -> u32 {
        let Some(cfg) = self.pz.ab.clone() else { return keys };
        // (every cast here, the rope's and the arrows', holds only on the ball's floor: hookCast's layer, layers.rs)
        self.ray_floor(i);
        let mut keys = keys;
        let tick = self.tick - 1;
        let gravity = self.grav.is_some();
        let aim = self.players[i].pw.aim;
        let h = self.players[i].h;
        // (a predictor's: only the page's own ball casts a rope, predict_modes.rs)
        let fire = self.pred_mode(i, super::predict_modes::PRED_FIRE) != Some(false);
        let held = if stunned { 0 } else { keys & KEY_ABS };
        let was = {
            let s = self.players[i].pw.ab.get_or_insert_with(Default::default);
            let was = s.k;
            s.k = held;
            was
        };
        // Grapple
        let gk = cfg.grapple;
        if gk != 0 {
            let s = self.players[i].pw.ab.as_mut().unwrap();
            if s.gl > 0 {
                s.gl -= 1;
            }
            if s.gf & GM_EMPTY != 0 && s.gm >= GRAPPLE_REARM {
                s.gf &= !GM_EMPTY;
            }
            if held & gk == 0 {
                s.gf &= !GM_RELEASE;
            }
            if held & gk == 0 || s.locked() || s.gf & GM_RELEASE != 0 {
                s.hook = None;
            } else if s.hook.is_none() && !fire {
                // (a predictor's ball not the page's own: nothing cast)
            } else if s.hook.is_none() {
                let (qx, qy) = { let b = self.sim.body(h); (b.px, b.py) };
                let dflt = if gravity { Some((0.0, -1.0)) } else { None };
                // (no aim sent, the default: the nearest wall in reach; a pointer's aim as it is)
                let d = if aim > 0 { self.aim_dir(i, keys, aim, dflt) } else { self.nearest_hold(qx, qy, cfg.rope, gravity).or_else(|| self.aim_dir(i, keys, aim, dflt)) };
                let hit = d.and_then(|(dx, dy)| self.sim.hook_cast(qx, qy, qx + dx * cfg.rope, qy + dy * cfg.rope));
                if let Some((hx, hy)) = hit {
                    self.players[i].pw.ab.as_mut().unwrap().hook = Some((fround(hx), fround(hy), fround(GRAPPLE_MIN_LEN.max(js_hypot(hx - qx, hy - qy)))));
                    if gravity && self.sim.grapple_jump && (hy - qy) * self.world_g() < 0.0 {
                        self.players[i].gj.jump.give_air();
                    }
                }
            } else if cfg.reel == 2 {
                let r = s.hook.as_mut().unwrap();
                r.2 = fround(GRAPPLE_MIN_LEN.max(r.2 - GRAPPLE_REEL_PULL * DT));
            } else if cfg.reel == 1 && gravity {
                let dy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
                if dy != 0.0 {
                    let r = s.hook.as_mut().unwrap();
                    r.2 = fround(GRAPPLE_MIN_LEN.max((cfg.rope + 2.0).min(r.2 + dy * GRAPPLE_REEL_KEYS * DT)));
                }
            }
            // (on a rope it drains, empty it lets go; off one it refills)
            let s = self.players[i].pw.ab.as_mut().unwrap();
            if s.hook.is_some() {
                s.gm = s.gm.saturating_sub(1);
                if s.gm == 0 {
                    s.hook = None;
                    s.gf |= GM_EMPTY | GM_RELEASE;
                }
            } else if s.gm < GRAPPLE_METER && tick % GRAPPLE_REFILL == 0 {
                s.gm += 1;
            }
        }
        // Heavy
        if cfg.heavy != 0 {
            let s = self.players[i].pw.ab.as_mut().unwrap();
            let mut hv = held & cfg.heavy != 0;
            if cfg.meter > 0.0 {
                if s.fuel > cfg.meter {
                    s.fuel = cfg.meter;
                }
                if hv {
                    s.fuel = (s.fuel - 1.0).max(0.0);
                } else if s.fuel < cfg.meter && tick % HEAVY_REFILL == 0 {
                    s.fuel += 1.0;
                }
                hv = hv && s.fuel > 0.0;
            }
            if hv != s.hv {
                s.hv = hv;
                self.fit_ball(i);
            }
            if hv && gravity {
                let (vx, vy) = { let b = self.sim.body(h); (b.vx, b.vy) };
                let g = self.world_g();
                self.sim.set_velocity(h, vx, vy + g * HEAVY_FALL * DT);
            }
        }
        // Thrusters (a gravity map from feel 2: thrustfeel.rs, the keys say where the push goes)
        if cfg.thrusters() && gravity && self.thrust_feel() >= 2 {
            // (feel 3: Up on the ground is the room's jump, and stays the jump while that jump rises with Up held since,
            // so it is never cut; the thrusters take Up from the top of it, and a fresh Up in the air: thrustfeel.rs)
            let jump = self.thrust_feel() >= 3 && !stunned && keys & KEY_UP != 0 && {
                let j = &self.players[i].gj.jump;
                self.is_grounded(h, 1.0) || (j.rising && j.up)
            };
            self.thrust_feel2(i, if jump { keys & !KEY_UP } else { keys }, stunned, cfg.fuel, tick);
            keys &= !(KEY_LEFT | KEY_RIGHT | if jump { 0 } else { KEY_UP });
        } else if cfg.thrusters() {
            let mut l = if keys & (KEY_LEFT | KEY_UP) != 0 { 1.0 } else { 0.0 };
            let mut r = if keys & (KEY_RIGHT | KEY_UP) != 0 { 1.0 } else { 0.0 };
            if stunned {
                l = 0.0;
                r = 0.0;
            }
            let grounded = cfg.fuel && gravity && self.is_grounded(h, 1.0);
            let s = self.players[i].pw.ab.as_mut().unwrap();
            if cfg.fuel {
                if s.fuel <= 0.0 {
                    l = 0.0;
                    r = 0.0;
                }
                if l + r != 0.0 {
                    s.fuel = (s.fuel - (l + r)).max(0.0);
                } else {
                    s.fuel = THRUST_FUEL.min(s.fuel + if !gravity || grounded { THRUST_REFILL_GROUND } else if tick % THRUST_REFILL_AIR == 0 { 1.0 } else { 0.0 });
                }
            }
            let al = (l - r) * THRUST_TORQUE - s.tw * (if gravity { THRUST_DAMP } else { THRUST_DAMP_TD }) - (if gravity { s.th * THRUST_RIGHT } else { 0.0 });
            s.tw += al * DT;
            s.th += s.tw * DT;
            if gravity && s.th.abs() > THRUST_MAX_TILT {
                s.th = s.th.signum() * THRUST_MAX_TILT;
                if s.tw * s.th > 0.0 {
                    s.tw = 0.0;
                }
            } else if !gravity {
                if s.th > std::f64::consts::PI {
                    s.th -= std::f64::consts::PI * 2.0;
                } else if s.th < -std::f64::consts::PI {
                    s.th += std::f64::consts::PI * 2.0;
                }
            }
            s.th = fround(s.th);
            s.tw = fround(s.tw);
            s.thr = (l as u32) | ((r as u32) << 1);
            let n = l + r;
            if n != 0.0 {
                let (hx, hy) = (jsmath::sin(s.th), -jsmath::cos(s.th));
                let (vx, vy) = { let b = self.sim.body(h); (b.vx, b.vy) };
                if vx * hx + vy * hy < THRUST_MAX {
                    let g = self.world_g();
                    let a = (if gravity { THRUST_EACH * (if g != 0.0 { g } else { 11.0 }) } else { THRUST_TOP_DOWN }) * n * DT;
                    self.sim.set_velocity(h, vx + hx * a, vy + hy * a);
                }
            }
            keys &= !(KEY_LEFT | KEY_RIGHT | KEY_UP | if gravity { 0 } else { KEY_DOWN });
        }
        // Arrows (arrows.rs)
        if cfg.arrows != 0 {
            self.arrows_input(i, keys, was, held, &cfg, tick);
        }
        keys
    }
    /// abilities.ts abilityRopes, before the step, in the world's body order: a popped ball's state back to rest; hit
    /// points come back one at a time while untouched; a rope the ball is well past lets go, else it pulls (not in the
    /// air or frozen solid)
    pub(crate) fn ability_ropes(&mut self, order: &[usize]) {
        let Some(fx) = self.pz.ab.as_ref().map(|c| c.fx()) else { return };
        for &k in order {
            let h = self.players[k].h;
            let active = self.sim.bodies[h as usize].active;
            let Some(s) = self.players[k].pw.ab.as_mut() else { continue };
            if !active {
                if s.busy() {
                    let hv = s.hv;
                    *s = AbState::default();
                    if hv {
                        self.fit_ball(k);
                    }
                }
                continue;
            }
            if s.dmg != 0 && fx == "damage" {
                s.heal += 1;
                if s.heal >= super::arrows::HP_REGEN {
                    s.dmg -= 1;
                    s.heal = 0;
                }
            }
            let Some((hx, hy, len)) = s.hook else { continue };
            let (qx, qy) = { let b = self.sim.body(h); (b.px, b.py) };
            if js_hypot(hx - qx, hy - qy) > len + GRAPPLE_BREAK_PAST {
                self.players[k].pw.ab.as_mut().unwrap().hook = None;
                continue;
            }
            // (nor a ball in a cannon, cannon.rs)
            if !self.airborne(k) && self.players[k].frozen == 0 && self.players[k].pw.cn.can == 0 {
                self.hook_pull(k, hx, hy, len);
            }
        }
    }
    /// abilities.ts abKnock: a hit that changed this ball's speed by `dv` tiles/s this tick snaps its Grapple rope (a
    /// big one: GRAPPLE_SNAP_DV), with a wait before the next and the key to let go
    pub(crate) fn ab_knock(&mut self, i: usize, dv: f64) {
        if !(dv >= GRAPPLE_SNAP_DV) || self.pz.ab.as_ref().map_or(true, |c| c.grapple == 0) {
            return;
        }
        let Some(s) = self.players[i].pw.ab.as_mut().filter(|s| s.hook.is_some()) else { return };
        s.hook = None;
        s.gl = GRAPPLE_SNAP_LOCK;
        s.gf |= GM_RELEASE;
    }
    /// abilities.ts abw's post-solve, right after the step: each touching contact between a roped ball and anything
    /// that moves pushes it by its normal impulses over its mass (b2Body_GetContactData's, as the facade reads them);
    /// a big push snaps the rope (walls never do)
    pub(crate) fn ab_post_solve(&mut self) {
        if self.pz.ab.as_ref().map_or(true, |c| c.grapple == 0) {
            return;
        }
        // (B3World.postSolve: each touching contact's impulses read from the first moving body of each, kept on the
        // contact; one Box2D no longer counts as touching keeps what it had while the facade's touch lasts)
        let mut bodies: Vec<i32> = vec![];
        for c in self.sim.contacts.values() {
            if !c.touching || !c.enabled {
                continue;
            }
            let (Some(a), Some(b)) = (self.sim.shapes.get(c.sa as usize).and_then(|s| s.as_ref()), self.sim.shapes.get(c.sb as usize).and_then(|s| s.as_ref())) else { continue };
            let body = if self.sim.bodies[a.body as usize].dynamic { a.body } else { b.body };
            if !bodies.contains(&body) {
                bodies.push(body);
            }
        }
        let mut buf = vec![0f32; 64 * 13];
        for h in bodies {
            let n = unsafe { crate::tb2::tb_body_contacts(h, buf.as_mut_ptr(), 64) } as usize;
            for c in 0..n {
                let o = &buf[c * 13..c * 13 + 13];
                if let Some(ct) = self.sim.contacts.get_mut(&(o[0] as i64 * 1048576 + o[1] as i64)) {
                    ct.imp = [o[8] as f64, o[12] as f64];
                }
            }
        }
        // (Grapple's snap: each contact's push on a roped ball from anything that moves, as the change in its speed)
        let roped: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0 && self.players[k].pw.ab.as_ref().map_or(false, |s| s.hook.is_some())).collect();
        for k in roped {
            let h = self.players[k].h;
            let mass = self.players[k].mass;
            let mut hit = false;
            for ct in self.sim.contacts.values() {
                if !ct.touching || !ct.enabled {
                    continue;
                }
                let (Some(a), Some(b)) = (self.sim.shapes.get(ct.sa as usize).and_then(|s| s.as_ref()), self.sim.shapes.get(ct.sb as usize).and_then(|s| s.as_ref())) else { continue };
                let other = if a.body == h { b.body } else if b.body == h { a.body } else { continue };
                if !self.sim.bodies[other as usize].dynamic {
                    continue;
                }
                let j: f64 = ct.imp.iter().take(ct.count.min(2)).sum();
                if j / mass >= GRAPPLE_SNAP_DV {
                    hit = true;
                }
            }
            if hit {
                self.ab_knock(k, GRAPPLE_SNAP_DV);
            }
        }
    }
    /// modeBrain.ts modeBlockJson's abilities: ,"a":[[id, AbState], ...] for every live ball with ability state, in the
    /// room's order, and "w": the arrows in flight as the state lists them ([] none); None in a game without abilities
    pub(crate) fn ab_brain(&self) -> Option<String> {
        self.pz.ab.as_ref()?;
        let rows: Vec<Value> = self.players.iter().filter(|p| p.alive && p.h >= 0).filter_map(|p| p.pw.ab.as_ref().map(|s| serde_json::json!([p.id, s.to_json()]))).collect();
        let w = self.arrows_json().unwrap_or_else(|| Value::Array(vec![]));
        Some(format!(",\"a\":{},\"w\":{}", super::runs::canon_json(&Value::Array(rows)), super::runs::canon_json(&w)))
    }
    /// abilBrain.ts encodeAbil: each ball's Thrusters heading for the brain (u8 10, u8 n, then per live ball with ability
    /// state, in the room's order, u8 id and f32 th); a game with Thrusters and no mode block sends it on every state
    pub(crate) fn ab_heads(&self) -> Vec<u8> {
        let rows: Vec<(u8, f64)> = self.players.iter().filter(|p| p.alive && p.h >= 0).filter_map(|p| p.pw.ab.as_ref().map(|s| (p.id, s.th))).take(255).collect();
        let mut out = vec![10u8, rows.len() as u8];
        for (id, th) in rows {
            out.push(id);
            out.extend_from_slice(&(th as f32).to_le_bytes());
        }
        out
    }
    /// powerBrain.ts encodePower: each live ball's powerup state away from rest for the brain (u8 11, u8 n, then per ball
    /// u8 id, u16 mask and its fields, powerBrain.ts's layout), None when every ball is at rest; `abilities`: the game has
    /// no mode block, so the ability state away from rest goes too
    pub(crate) fn power_block(&self, abilities: bool) -> Option<Vec<u8>> {
        let t = self.tick;
        let ab_on = abilities && self.pz.ab.is_some();
        let mut rows: Vec<Vec<u8>> = vec![];
        for p in self.players.iter().filter(|p| p.alive && p.h >= 0) {
            if rows.len() >= 255 {
                break;
            }
            let u8_ = |x: u32| x.min(255) as u8;
            let u16_ = |x: u32| x.min(65535) as u16;
            let held: Vec<(u8, u16)> = (0..super::POWERUPS.len()).filter(|&i| super::SPACE_KINDS.contains(&super::POWERUPS[i]) && p.pu[i] > t).map(|i| (i as u8, u16_(t.saturating_sub(p.pu_at[i])))).collect();
            let s = if ab_on { p.pw.ab.as_ref() } else { None };
            let ab_busy = s.is_some_and(|s| s.cd != 0 || s.gm != GRAPPLE_METER || s.gl != 0 || s.gf != 0);
            let m: u16 = (if u8_(p.dash) > 0 { 1 } else { 0 })
                | (if u8_(p.pw.blink) > 0 { 2 } else { 0 })
                | (if u16_(p.dash_cd) > 0 { 4 } else { 0 })
                | (if u8_(p.oil) > 0 { 8 } else { 0 })
                | (if u8_(p.gj.jet) > 0 { 16 } else { 0 })
                | (if u8_(p.sit) > 0 { 32 } else { 0 })
                | (if u8_(p.grapple) > 0 { 64 } else { 0 })
                | (if u16_(p.pw.hvy) > 0 { 128 } else { 0 })
                | (if p.hook.is_some() { 256 } else { 0 })
                | (if p.pw.act != 0 { 512 } else { 0 })
                | (if held.len() >= 2 { 1024 } else { 0 })
                | (if p.tm.guard_ready > t { 2048 } else { 0 })
                | (if ab_busy { 4096 } else { 0 })
                | (if s.is_some_and(|s| s.hook.is_some()) { 8192 } else { 0 });
            if m == 0 {
                continue;
            }
            let mut b = vec![p.id];
            b.extend_from_slice(&m.to_le_bytes());
            if m & 1 != 0 {
                b.push(u8_(p.dash));
            }
            if m & 2 != 0 {
                b.push(u8_(p.pw.blink));
            }
            if m & 4 != 0 {
                b.extend_from_slice(&u16_(p.dash_cd).to_le_bytes());
            }
            if m & 8 != 0 {
                b.push(u8_(p.oil));
            }
            if m & 16 != 0 {
                b.push(u8_(p.gj.jet));
            }
            if m & 32 != 0 {
                b.push(u8_(p.sit));
            }
            if m & 64 != 0 {
                b.push(u8_(p.grapple));
            }
            if m & 128 != 0 {
                b.extend_from_slice(&u16_(p.pw.hvy).to_le_bytes());
            }
            if let Some((x, y, len, _)) = p.hook {
                for v in [x, y, len] {
                    b.extend_from_slice(&v.to_le_bytes());
                }
            }
            if m & 512 != 0 {
                b.push(u8_(p.pw.act));
            }
            if m & 1024 != 0 {
                b.push(held.len() as u8);
                for (i, a) in &held {
                    b.push(*i);
                    b.extend_from_slice(&a.to_le_bytes());
                }
            }
            if m & 2048 != 0 {
                b.extend_from_slice(&u16_(p.tm.guard_ready - t).to_le_bytes());
            }
            if let (true, Some(s)) = (m & 4096 != 0, s) {
                b.extend_from_slice(&[u8_(s.cd), u8_(s.gm), u8_(s.gl), u8_(s.gf)]);
            }
            if let Some((x, y, len)) = s.and_then(|s| s.hook) {
                for v in [x, y, len] {
                    b.extend_from_slice(&v.to_le_bytes());
                }
            }
            rows.push(b);
        }
        if rows.is_empty() {
            return None;
        }
        let mut out = vec![11u8, rows.len() as u8];
        for r in rows {
            out.extend_from_slice(&r);
        }
        Some(out)
    }
    /// abilities.ts abSnapBlock over server/abilities.ts abilitySnap's list: each live ball with ability state, in the
    /// room's order (None: no block)
    pub(crate) fn ab_block(&self) -> Option<Vec<u8>> {
        self.pz.ab.as_ref()?;
        let list: Vec<(u8, &AbState)> = self.players.iter().filter(|p| p.alive && p.h >= 0).filter_map(|p| p.pw.ab.as_ref().map(|s| (p.id, s))).collect();
        let rows: Vec<&(u8, &AbState)> = list.iter().filter(|(_, s)| s.k != 0 || s.hook.is_some() || s.th != 0.0 || s.tw != 0.0 || s.chg != 0 || s.cd != 0 || s.fuel != THRUST_FUEL).collect();
        let gms: Vec<&(u8, &AbState)> = list.iter().filter(|(_, s)| s.gm_busy()).take(255).collect();
        if rows.is_empty() && gms.is_empty() {
            return None;
        }
        let mut out = vec![rows.len().min(255) as u8];
        // (fuel-wide: each row's fuel over 255, which its byte cannot say)
        let mut wide: Vec<(u8, u8)> = vec![];
        for (id, s) in rows.iter().take(255) {
            let m = (if s.k & KEY_AB1 != 0 { 1 } else { 0 }) | (if s.k & KEY_AB2 != 0 { 2 } else { 0 }) | (if s.th != 0.0 || s.tw != 0.0 { 4 } else { 0 }) | (if s.hook.is_some() { 8 } else { 0 }) | (if s.chg != 0 || s.cd != 0 { 16 } else { 0 }) | (if s.fuel != THRUST_FUEL { 32 } else { 0 }) | (if s.k & KEY_AB3 != 0 { 64 } else { 0 }) | (if fuel_half(s.fuel) { 128 } else { 0 });
            out.push(*id);
            out.push(m);
            if m & 4 != 0 {
                out.extend_from_slice(&(s.th as f32).to_le_bytes());
                out.extend_from_slice(&(s.tw as f32).to_le_bytes());
            }
            if let Some((x, y, len)) = s.hook {
                out.extend_from_slice(&(x as f32).to_le_bytes());
                out.extend_from_slice(&(y as f32).to_le_bytes());
                out.extend_from_slice(&(len as f32).to_le_bytes());
            }
            if m & 16 != 0 {
                out.push(s.chg.min(255) as u8);
                out.push(s.cd.min(255) as u8);
            }
            if m & 32 != 0 {
                out.push(super::js_round(s.fuel).clamp(0.0, 255.0) as u8);
                if let Some(v) = fuel_wide(s.fuel) {
                    wide.push((*id, v));
                }
            }
        }
        if !gms.is_empty() || !wide.is_empty() {
            out.push(gms.len() as u8);
            for (id, s) in gms {
                out.extend_from_slice(&[*id, s.gm.min(255) as u8, s.gl.min(255) as u8, (s.gf & 255) as u8]);
            }
        }
        if !wide.is_empty() {
            out.push(wide.len() as u8);
            for (id, v) in wide {
                out.extend_from_slice(&[id, v]);
            }
        }
        Some(out)
    }
}

/// the ability block without these balls' rows and meters (a cloaked ball, cloak.rs cut_body); None: nothing left
/// thrust-feel-3 (room-13p): a row's bit 128, "half a unit less than the fuel byte": a feel 3 tank burns half a unit a
/// push tick, and the byte is a whole unit (js_round: x.5 goes as x + 1), so a page that reads the bit has the room's own
/// fuel (shared/simData/abilities.ts readAbBlock). Only under 255, where the byte is exact. A page from before ignores the bit and
/// reads x + 1 as it always did (its predictor is up to one push tick off where the tank runs dry: 0.05 tiles at 7 ticks,
/// thrustfeel.rs thrustfeel_empty_edge); a room from before never sets it (feel 2's fuel is whole units). No bytes
/// added: cut_ab's row lengths are unchanged.
pub(crate) fn fuel_half(fuel: f64) -> bool {
    fuel < 255.0 && super::js_round(fuel) - fuel == 0.5
}
/// fuel-wide (room-13r): a row's fuel over 255 (Thrusters' tank is 360), which its byte clamps to 255, in a section
/// after the Grapple meters: a count, then (id, (fuel - 255) * 2) for each such row, half units exact up to 382.5. The
/// meters' count is always written before it (0 when none). A page from before reads the rows, then the meters, and
/// stops (shared/simData/abilities.ts readAbBlock): it reads 255 there as it always did (the gauge at 71%); a room from
/// before never writes it. None: the byte says it (255 and under)
pub(crate) fn fuel_wide(fuel: f64) -> Option<u8> {
    (fuel > 255.0).then(|| super::js_round((fuel - 255.0) * 2.0).clamp(1.0, 255.0) as u8)
}
pub fn cut_ab(part: &[u8], hidden: &[u8]) -> Option<Vec<u8>> {
    let n = part[0] as usize;
    let mut o = 1;
    let mut rows: Vec<&[u8]> = vec![];
    for _ in 0..n {
        let m = part[o + 1];
        let len = 2 + if m & 4 != 0 { 8 } else { 0 } + if m & 8 != 0 { 12 } else { 0 } + if m & 16 != 0 { 2 } else { 0 } + if m & 32 != 0 { 1 } else { 0 };
        if !hidden.contains(&part[o]) {
            rows.push(&part[o..o + len]);
        }
        o += len;
    }
    let mut gms: Vec<&[u8]> = vec![];
    if o < part.len() {
        let g = part[o] as usize;
        o += 1;
        for k in 0..g {
            let e = &part[o + 4 * k..o + 4 * k + 4];
            if !hidden.contains(&e[0]) {
                gms.push(e);
            }
        }
        o += 4 * g;
    }
    // (fuel-wide's section after the meters: its entries of hidden balls dropped too)
    let mut wide: Vec<&[u8]> = vec![];
    if o < part.len() {
        let w = part[o] as usize;
        o += 1;
        wide = part[o..o + 2 * w].chunks(2).filter(|e| !hidden.contains(&e[0])).collect();
    }
    if rows.is_empty() && gms.is_empty() {
        return None;
    }
    let mut out = vec![rows.len() as u8];
    for r in rows {
        out.extend_from_slice(r);
    }
    if !gms.is_empty() || !wide.is_empty() {
        out.push(gms.len() as u8);
        for g in gms {
            out.extend_from_slice(g);
        }
    }
    if !wide.is_empty() {
        out.push(wide.len() as u8);
        for e in wide {
            out.extend_from_slice(e);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    /// the mode block's AbState as modeBrain.ts canonJson writes the room's object: keys sorted, numbers as JavaScript
    /// writes them, dmg and heal only once an arrow hit
    #[test]
    fn ab_state_as_the_brain_reads_it() {
        let mut s = super::AbState { k: 64, hook: Some((3.5, 2.25, 9.0)), th: 0.25, ..Default::default() };
        assert_eq!(crate::room::runs::canon_json(&s.to_json()), r#"{"cd":0,"chg":0,"fuel":360,"gf":0,"gl":0,"gm":180,"hook":{"end":9007199254740991,"len":9,"x":3.5,"y":2.25},"hv":false,"k":64,"th":0.25,"thr":0,"tw":0}"#);
        s.hit = true;
        s.dmg = 2;
        assert!(crate::room::runs::canon_json(&s.to_json()).contains(r#""dmg":2,"fuel":360,"gf":0,"gl":0,"gm":180,"heal":0,"#));
    }
}
