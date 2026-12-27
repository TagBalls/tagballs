use super::Room;
use serde_json::{json, Map, Value};

/// constants.ts PHYS_CLASSIC (rules.ts physFor(undefined)), in its key order
const PHYS_CLASSIC: &str = r#"{"ballRadius":0.475,"accel":3.75,"maxSpeed":6.25,"damping":0.5042016806722689,"angularDamping":0.5042016806722689,"ballFriction":0.5,"wallFriction":0.5,"wallRestitution":0.2,"rubberRestitution":0.85,"ballRestitution":0.2,"cushionRestitution":0,"cushionFriction":0.05,"velocityIterations":8,"positionIterations":3,"gripAccel":4.65,"gripMaxSpeed":6.25,"speedTileMax":12.5,"superBoost":1,"speedTileAccel":5.55,"boostImpulse":17.5,"boostRadius":0.36,"boostTo":18.75,"gripSpeedTileAccel":6.45,"bombRadius":7,"bombImpulse":27.5,"bombTrigger":0.84,"goalRadius":3,"goalImpulse":9.6,"blastRadius":5,"blastImpulse":14.1,"popRadius":3.5,"popImpulse":5.46,"popAll":1,"portalShoveRadius":4,"portalShoveImpulse":5.5,"spikeOuter":0.345,"spikeInner":0.24,"spikePoints":10,"gateInset":0.015,"flagRadius":0.345,"powerupRadius":0.35,"buttonRadius":0.22,"portalRadius":0.375,"puckRadius":0.975,"puckDensity":2,"puckDamping":0.5042016806722689,"puckRestitution":0.6,"puckFriction":0.5,"iceAccel":0.38,"iceDamping":0.04,"iceSpinSpeed":3.6,"iceSpinGrip":0.86,"iceSpinTurn":0.32,"mudMax":0.6,"mudDamping":2.2,"waterMax":0.65,"waterAccel":0.9,"waterDamping":0.7,"waterSurge":2.5,"waterBuoy":0.15,"waterSwimDamping":1.2,"waterSwimAccel":12,"waterSwimMax":4.5,"waterJumpOut":1,"waterPlunge":7,"sandMax":0.62,"sandAccel":0.8,"sandDamping":0.85,"sandSurge":3.5,"sandSink":0.2,"sandHold":3,"sandSinkDamp":14,"sandPlunge":18,"sandJump":0.9,"pitSwimAccel":9,"pitSwimMax":3.5,"pitDiveAccel":18,"pitDiveMax":5,"rampMaxLift":10,"airGravity":26,"airDamping":0.05,"bumperRadius":0.3,"bumperKick":13,"bumperCooldown":15,"conveyorAccel":2.5,"holeRadius":3.5,"holePull":56.25,"holeNear":0,"holeLaw":1,"holePop":1,"gripGravity":0.15,"gripSlideMax":2,"gripStick":0.3,"wallJumpSpeed":8.4,"wallJumpSide":5,"gripLetGo":2,"stickyRestitution":0.05,"stickyZone":0.3,"stickyPull":0.7,"slickPull":0.5,"stickyDrag":0.85,"slickDrag":0.35,"stickySnap":0.6,"checkpointRadius":0.35,"spawnSpread":1.6,"gravityAccel":6.5,"gravityMaxSpeed":6.5,"gravityDamping":0.15,"jumpSpeed":8.4,"airJumpMaxRise":4,"airJumpSpeed":8.4,"jumpCutSpeed":4.2}"#;
/// constants.ts TIMING (rules.ts timingFor(undefined))
const TIMING: &str = r#"{"respawnTicks":180,"grabShield":15,"gatePass":60,"spawnWarn":50,"boostCooldown":600,"bombCooldown":1800,"powerupRespawn":3600,"powerupFirstSpawn":3600,"powerupDuration":1200,"doorOpen":180,"doorShut":180,"doorWarn":60,"portalCooldown":1200,"jumpCooldown":12,"startCountdown":600,"firstCountdown":600,"endScreen":2400}"#;
/// b2/world.ts defaultB3Options(1 / TICK_RATE): the world's options every room is made with
const OPT: &str = r#"{"dt":0.016666666666666666,"substeps":4,"hertz":60,"dampingRatio":40,"wallDampingRatio":1,"pushMax":7.5,"restitutionThreshold":2.5,"maxSpeed":300,"speculative":false,"planckIntegration":true,"touchEnd":0.0125,"warmStarting":true,"stateOrder":true,"wireAngles":true,"continuous":false}"#;
/// b2/world.ts planckSlop()
const PLANCK_SLOP: f64 = 0.0125;
/// physFixLive.ts PHYS_FIX (the corner fix's switches)
const PHYS_FIX: &str = r#"{"CORNER_PASS":true,"TOI_TOUCH":true}"#;
/// unlocks.ts DEFAULT_COSMETICS.emotes
const DEFAULT_EMOTES: &str = r#"["gg","thumbsup","help","laugh","heart","sad","eyes","clap","egg"]"#;
/// protocol.ts PROTOCOL_VERSION (room.ts info().proto)
pub const PROTOCOL_VERSION: u32 = 25;
/// constants.ts DEFAULT_TEAM_SIZE
const DEFAULT_TEAM_SIZE: u32 = 4;
/// mapGame.ts EGG_WIN
const EGG_WIN: (u32, u32) = (10, 0);
/// constants.ts MAX_PLAYERS_PER_TEAM (mapGame.ts cleanMapGame's team size limit)
const MAX_PLAYERS_PER_TEAM: f64 = 12.0;
/// rules.ts PHYS_KEYS and TIMING_KEYS: the rules that change physFor's and timingFor's answer
const PHYS_KEYS: [&str; 5] = ["accel", "topSpeed", "bounce", "boostPower", "superBoost"];
const TIMING_KEYS: [&str; 6] = ["boostRespawn", "bombRespawn", "puLength", "puRespawn", "puFirst", "respawn"];
/// constants.ts's powerup lists (POWERUPS is room.rs's), rules.ts CUSTOM_ONLY_POWERUPS
const CLASSIC_PU: [&str; 3] = ["grip", "blast", "hunter"];
const OPT_IN_PU: [&str; 2] = ["swap", "blink"];
const GRAVITY_PU: [&str; 5] = ["triple", "walljump", "glide", "pound", "jet"];
const CUSTOM_ONLY_PU: [&str; 2] = ["grapple", "sitter"];
/// Rocket and Spin dash: only where a map's own pool places them (spinrocket.rs)
const MAP_ONLY_PU: [&str; 2] = ["rocket", "spin"];
/// mapPuLive.ts MAP_PU_LIVE: a map's own powerup pool is on
const MAP_PU_ON: bool = true;
/// puEnterLive.ts PU_ENTER_LIVE: powerups taken by rolling in
const PU_ENTER_ON: bool = true;
/// the recorder's clock at the start (trace-record.ts T0, Date.UTC(2026, 10, 16, 12)): a line base's t0
const RECORDER_T0: u64 = 1_794_830_400_000;

/// a room made here and read, its world freed (as net.rs closes a room's: worlds are a fixed pool in the C module)
fn drop_room(mut room: Room) {
    room.sim.free_world();
}

fn parse(s: &str) -> Value {
    serde_json::from_str(s).expect("base.rs constant")
}
/// a JSON number as JavaScript writes it (an integer without a fraction)
fn jnum(v: f64) -> Value {
    crate::objects::jnum(v)
}
/// Math.round
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}
/// rules.ts ruleValue for rules that may be missing (undefined: every rule's default)
fn rv(r: Option<&Value>, k: &str) -> f64 {
    super::rules::value(r.unwrap_or(&Value::Null), k)
}
fn has(r: Option<&Value>, k: &str) -> bool {
    r.and_then(|r| r.get(k)).is_some()
}

/// The constants every base carries, as base-ts.ts consts writes them (the check's other side)
pub fn consts() -> Value {
    let opt = parse(OPT);
    json!({ "phys": phys_for(None), "physTagballs": phys_for(Some(&json!({ "physics": 1 }))), "timing": timing_for(None), "opt": opt, "planckSlop": PLANCK_SLOP, "thresh": opt["restitutionThreshold"], "physFix": parse(PHYS_FIX), "defaultEmotes": parse(DEFAULT_EMOTES), "proto": PROTOCOL_VERSION, "teamSize": DEFAULT_TEAM_SIZE })
}

/// rules.ts physFor: the chosen set (physicsBase: Classic, or PHYS's values for TagBalls, physset.rs), scaled by the
/// sliders when any is set
pub fn phys_for(r: Option<&Value>) -> Value {
    let mut p = parse(PHYS_CLASSIC);
    if rv(r, "physics") != 0.0 {
        for (k, v) in super::physset::TAGBALLS {
            p[k] = jnum(v);
        }
    }
    if !PHYS_KEYS.iter().any(|k| has(r, k)) {
        return p;
    }
    let (a, s, b, bp) = (rv(r, "accel") / 100.0, rv(r, "topSpeed") / 100.0, rv(r, "bounce") / 100.0, rv(r, "boostPower") / 100.0);
    let g = |p: &Value, k: &str| p[k].as_f64().unwrap_or(0.0);
    let q = p.clone();
    for k in ["accel", "gripAccel", "speedTileAccel", "gripSpeedTileAccel", "gravityAccel"] {
        p[k] = jnum(g(&q, k) * a);
    }
    for k in ["maxSpeed", "gripMaxSpeed", "speedTileMax", "gravityMaxSpeed"] {
        p[k] = jnum(g(&q, k) * s);
    }
    p["wallRestitution"] = jnum(1f64.min(g(&q, "wallRestitution") * b));
    p["ballRestitution"] = jnum(1f64.min(g(&q, "ballRestitution") * b));
    p["boostImpulse"] = jnum(g(&q, "boostImpulse") * bp);
    p["boostTo"] = jnum(g(&q, "boostTo") * bp);
    p["superBoost"] = if rv(r, "superBoost") != 0.0 { q["superBoost"].clone() } else { json!(0) };
    p
}

/// rules.ts timingFor: TIMING, or every rule timer from the rules once any is set
pub fn timing_for(r: Option<&Value>) -> Value {
    let mut t = parse(TIMING);
    if !TIMING_KEYS.iter().any(|k| has(r, k)) {
        return t;
    }
    for (k, rule) in [("boostCooldown", "boostRespawn"), ("bombCooldown", "bombRespawn"), ("powerupDuration", "puLength"), ("powerupRespawn", "puRespawn"), ("powerupFirstSpawn", "puFirst"), ("respawnTicks", "respawn")] {
        t[k] = jnum(js_round(rv(r, rule) * 60.0));
    }
    t
}

/// rules.ts powerupsFor(rules, gravity, mapPowerups) with mapPowerups.ts cleanMapPowerups; `r` None is a public game's
/// (no rules at all: its pool's custom-only and opt-in kinds left out)
pub fn powerups_for(r: Option<&Value>, gravity: bool, pool: &Value) -> Vec<&'static str> {
    use super::POWERUPS;
    let mode = rv(r, "extraPu");
    let extras = mode == 1.0 || (mode == 0.0 && rv(r, "physics") != 0.0);
    let on = |k: &str| rv(r, &format!("pu_{k}")) != 0.0;
    let opt_in: Vec<&'static str> = OPT_IN_PU.iter().copied().filter(|k| on(k)).collect();
    let extra_list: Vec<&'static str> = POWERUPS.iter().copied().filter(|k| !CLASSIC_PU.contains(k) && !OPT_IN_PU.contains(k) && !MAP_ONLY_PU.contains(k)).collect();
    // (cleanMapPowerups: the known kinds in POWERUPS order; none, not a pool)
    let raw: Vec<&str> = pool.as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str()).collect());
    let clean: Vec<&'static str> = POWERUPS.iter().copied().filter(|k| raw.contains(k)).collect();
    if MAP_PU_ON && pool.is_array() && !clean.is_empty() {
        let fits = |k: &str| gravity || !GRAVITY_PU.contains(&k);
        let mut out: Vec<&'static str> = vec![];
        match r {
            None => out.extend(clean.iter().copied().filter(|k| fits(k) && !CUSTOM_ONLY_PU.contains(k) && !OPT_IN_PU.contains(k))),
            Some(rr) => {
                let set = |k: &str| rr.get(format!("pu_{k}")).map(|v| v.as_f64());
                let extra = |k: &str| extra_list.contains(&k) && !GRAVITY_PU.contains(&k);
                out.extend(clean.iter().copied().filter(|k| fits(k) && set(k) != Some(Some(0.0)) && (extras || !extra(k))));
                out.extend(POWERUPS.iter().copied().filter(|k| !MAP_ONLY_PU.contains(k) && set(k) == Some(Some(1.0)) && fits(k) && (extras || !extra(k))));
            }
        }
        let list: Vec<&'static str> = POWERUPS.iter().copied().filter(|k| out.contains(k)).collect();
        if !list.is_empty() {
            return list;
        }
        return powerups_for(r, gravity, &Value::Null);
    }
    let mut out: Vec<&'static str> = CLASSIC_PU.to_vec();
    if !extras {
        if gravity {
            out.extend(GRAVITY_PU.iter().copied().filter(|k| on(k)));
        }
    } else {
        out.extend(extra_list.iter().copied().filter(|k| on(k) && (r.is_some() || !CUSTOM_ONLY_PU.contains(k)) && (gravity || !GRAVITY_PU.contains(k))));
    }
    out.extend(opt_in);
    out
}

/// maps/queues.ts queueOf
pub fn queue_of(def: &Value) -> Value {
    if def["gravity"].as_f64().map_or(def["gravity"] == true, |g| g != 0.0) {
        json!("gravity")
    } else {
        def["mode"].clone()
    }
}
/// a map's gravity as the room parses it (`!!this.map.gravity`)
fn gravity_of(def: &Value) -> bool {
    super::gravity::map_gravity(def) > 0.0
}

/// mapGame.ts int: clamp(Math.round(v)) for a finite number
fn clamp_int(v: &Value, lo: f64, hi: f64) -> Option<i64> {
    v.as_f64().filter(|x| x.is_finite()).map(|x| js_round(x).min(hi).max(lo) as i64)
}

/// The settings room.ts's constructor makes (its defaults, the ones asked for over them, a private game's rules
/// emptied or a public game's Expert bots, an Eggball map's win when nobody chose another), and the normal game
/// (time, cap, mercy) it keeps for customGame
fn constructed(def: &Value, title: &str, private: bool, asked: Option<&Value>) -> (Value, (Value, Value, Value)) {
    let mut s = json!({ "timeLimitMin": 6, "capLimit": 0, "mercy": 3, "flagReset": 5, "teamSize": DEFAULT_TEAM_SIZE, "bots": true, "mapId": def["id"], "listed": true, "title": title, "botLevel": "expert" });
    if let Some(Value::Object(a)) = asked {
        for (k, v) in a {
            s[k.as_str()] = v.clone();
        }
    }
    if private {
        s["rules"] = json!({});
    } else {
        s["botLevel"] = json!("expert");
    }
    // (winFor: GAME_DEFAULTS' cap and mercy on an Eggball map are Eggball's)
    if s["capLimit"] == json!(0) && s["mercy"] == json!(3) && def["mode"] == "egg" {
        s["capLimit"] = json!(EGG_WIN.0);
        s["mercy"] = json!(EGG_WIN.1);
    }
    let normal = (s["timeLimitMin"].clone(), s["capLimit"].clone(), s["mercy"].clone());
    // (loadMap)
    s["mapId"] = def["id"].clone();
    (s, normal)
}

/// room.ts takeMapGame with mapGame.ts mapGameSettings: a private game on a map with its own game takes it; the
/// cleaned rules, which setRules then sets (physFor and timingFor from them)
fn take_map_game(s: &mut Value, def: &Value) -> Option<Value> {
    let g = &def["game"];
    if g.is_null() || g == &Value::Bool(false) || g.as_str() == Some("") || g.as_f64() == Some(0.0) {
        return None;
    }
    let egg = def["mode"] == "egg";
    let win = if egg { EGG_WIN } else { (0, 3) };
    let obj = g.is_object();
    let pick = |k: &str, lo: f64, hi: f64, d: i64| if obj { clamp_int(&g[k], lo, hi).unwrap_or(d) } else { d };
    s["timeLimitMin"] = json!(pick("timeLimitMin", 1.0, 30.0, 6));
    s["capLimit"] = json!(pick("capLimit", 0.0, 20.0, win.0 as i64));
    s["mercy"] = json!(pick("mercy", 0.0, 10.0, win.1 as i64));
    s["teamSize"] = json!(pick("teamSize", 1.0, MAX_PLAYERS_PER_TEAM, DEFAULT_TEAM_SIZE as i64));
    s["bots"] = json!(!(obj && g["bots"] == false));
    s["botLevel"] = json!(match g["botLevel"].as_str() { Some(l @ ("rookie" | "regular" | "elite")) if obj => l, _ => "expert" });
    s["flagReset"] = json!(pick("flagReset", 0.0, 15.0, 5));
    s["gravityStyle"] = json!(if obj && g["gravityStyle"] == "new" { "new" } else { "classic" });
    s["switching"] = json!(match g["switching"].as_str() { Some(w @ ("any" | "off")) if obj => w, _ => "fair" });
    let rules = Value::Object(super::rules::clean_rules(&g["rules"]));
    s["rules"] = rules.clone();
    Some(rules)
}

/// room.ts info(): the room as a page's init and {t: 'room'} show it, for a room nobody is in yet (`region` None: a
/// room no host made, the recorder's: '')
pub fn info(room: &Room, id: &str, code: &Value, name: &str, region: &str) -> Value {
    let mut s = room.settings.clone();
    s["locked"] = json!(room.locked());
    room.list_view(&mut s);
    room.queue_view(&mut s);
    let mut info = json!({ "engine": "b3", "id": id, "code": code, "name": name, "private": room.is_private, "mapId": room.map_def["id"], "mapName": room.map_def["name"], "mode": room.map_def["mode"], "gravity": gravity_of(&room.map_def), "settings": s, "region": region, "proto": PROTOCOL_VERSION });
    room.wall_jump_info(&mut info);
    info
}

/// The init a page gets, for nobody (Room.initMsg({id: -1}) before anyone joins): the room opened from `base` itself
fn init_of(def: &Value, base: &Value, id: &str, code: &Value, name: &str, region: &str) -> Value {
    let mut b = base.clone();
    b["init"] = json!({ "t": "init", "you": -1, "tick": 0, "room": {}, "map": def, "players": [], "state": null, "feats": [] });
    // (a map this engine can't play: the gate's word, room.rs room_gate; game() puts it in the base's `refused`)
    let room = match Room::from_map(def, &b, &[]) {
        Ok(r) => r,
        Err(why) => return json!({ "t": "init", "refused": why }),
    };
    // (stateMsg's key order: the skip and bots votes before a mode's own block, as room.ts writes them; a Dedicated
    // room's state messages keep the room's own order, which a page reads the same)
    let mut state = Map::new();
    let st = room.state_json();
    let o = st.as_object().cloned().unwrap_or_default();
    for (k, v) in &o {
        if !matches!(k.as_str(), "skip" | "bots") {
            state.insert(k.clone(), v.clone());
        }
        if k == "flagLock" {
            for x in ["skip", "bots"] {
                if let Some(v) = o.get(x) {
                    state.insert(x.to_string(), v.clone());
                }
            }
        }
    }
    let init = json!({ "t": "init", "you": -1, "tick": room.tick, "room": info(&room, id, code, name, region), "map": def, "players": [], "state": state, "feats": room.feats_json() });
    drop_room(room);
    init
}

/// A page's local game (game/localCore.ts: GameHost.makeRoom, then the page's settings over the room's): the base
/// rsRoom.ts rsBaseOf reads from the TypeScript room made for it. `spec`: {map, isPrivate, settings?, name?, id?,
/// code?, region?, seed?, t0?} (name: Tutorial or Practice; id r1, GameHost's first; code 'local' for a private game;
/// region 'local'). Without the parts nothing reads (features, marsSpawn; t0 only when given).
/// A scenario's setup as data: `asked`, the settings handed to room.ts's constructor (the bot
/// playtest's `new Room`: a map's own game still goes over them); `rules`, a private game's rulesNow after the page's
/// settings (room.ts setRules: the rules cleaned, physFor and timingFor and the powerups from them: the Sandbox's
/// physics set and Try new stuff rows, the Fitting room's respawn).
pub fn game(spec: &Value) -> Value {
    let def = &spec["map"];
    let private = spec["isPrivate"] == true;
    let name = spec["name"].as_str().unwrap_or(if private { "Tutorial" } else { "Practice" });
    let id = spec["id"].as_str().unwrap_or("r1");
    let code = if spec.get("code").is_some() { spec["code"].clone() } else if private { json!("local") } else { Value::Null };
    let region = spec["region"].as_str().unwrap_or("local");
    let seed = spec["seed"].as_u64().unwrap_or(1);
    let (mut s, normal) = constructed(def, name, private, spec.get("asked").filter(|a| a.is_object()));
    let mut rules = if private { take_map_game(&mut s, def) } else { None };
    // (localCore: the page's settings over the room's, as they are: no setRules)
    if let Some(Value::Object(a)) = spec.get("settings") {
        for (k, v) in a {
            s[k.as_str()] = v.clone();
        }
    }
    // (a scenario's rulesNow: setRules, which a public room ignores)
    if let Some(r) = spec.get("rules").filter(|r| private && r.is_object()) {
        let c = Value::Object(super::rules::clean_rules(r));
        s["rules"] = c.clone();
        rules = Some(c);
    }
    let r = if private { Some(&s["rules"]) } else { None };
    let grav = gravity_of(def);
    // (rankedRoom: a public room in a rated mode (ratedQueueOf on the 'any' queue) with its normal game)
    let ranked = !private && !grav && matches!(def["mode"].as_str(), Some("ctf") | Some("nf")) && (s["timeLimitMin"].clone(), s["capLimit"].clone(), s["mercy"].clone()) == normal;
    let mut b = json!({ "map": def, "players": [], "phys": phys_for(rules.as_ref()), "timing": timing_for(rules.as_ref()), "opt": parse(OPT), "planckSlop": PLANCK_SLOP, "thresh": parse(OPT)["restitutionThreshold"], "init": null, "seed": seed, "seed0": seed,
        "flagReset": if private && def["mode"] == "nf" { s.get("flagReset").cloned().unwrap_or(json!(0)) } else { json!(0) },
        "puKinds": powerups_for(r, grav, &def["powerups"]), "puRollIn": PU_ENTER_ON && !(private && rv(r, "puPickup") != 0.0 && has(r, "puPickup")),
        "puMystery": private && super::powers::mystery_on(&json!({ "isPrivate": true, "settings": { "rules": s["rules"] } }), def),
        "timeLimitMin": s["timeLimitMin"], "capLimit": s["capLimit"], "mercy": s["mercy"], "fillTo": 0, "physFix": parse(PHYS_FIX), "settings": s, "isPrivate": private, "tick": 0 });
    if let Some(t0) = spec.get("t0").filter(|t| t.is_number()) {
        b["t0"] = t0.clone();
    }
    b["defaultEmotes"] = parse(DEFAULT_EMOTES);
    b["rankedRoom"] = json!(ranked);
    if private {
        b["lobby"] = json!(true);
    }
    b["humanOnly"] = json!(false);
    b["init"] = init_of(def, &b, id, &code, name, region);
    // (refused: the page's module opens no room, rsRoom.ts rsRoomForGame; the site says custom.rs FLOOR_GAP_COPY)
    if let Some(why) = b["init"]["refused"].as_str().map(String::from) {
        b["refused"] = json!(why);
    }
    // (a local game told the gravity rule set to play, `gravityFeel`: the rs-pred harness plays each kept game under the
    // rule set its frames were recorded under; the room says it in RoomInfo.gf and the page's predictor follows,
    // gravfeel.rs feel_of. Absent: this build's FEEL, as before)
    if let Some(g) = spec.get("gravityFeel").filter(|g| g.as_u64().is_some_and(|n| n >= 1)) {
        b["phys"]["gravityFeel"] = g.clone();
    }
    if let Some(v) = spec.get("vote").filter(|v| !private && v.is_object()) {
        local_vote(&mut b, def, v);
    }
    b
}

/// A public local game's end vote (game/localVote.ts; TS-OFF practice-mix): the TypeScript room GameHost makes for it
/// is on the 'any' line, a home-mode line, so its vote is drawMixedOptions' with the For fun pick (funVote.ts: 'any' is
/// one of FUN_QUEUES). `v`: {home, rotations: [[key, ids]], alt, fun: {minis, modes} | null, maps: {id: def}}, the
/// built-in maps from the page (the module has none). The room's rotation is the map picked (localCore.ts makeTs);
/// the home maps are its home mode's rotations (mix_home reads the home from `queue`: Eggball's and Boostball's, else
/// capture the flag's); the catalog holds the map, the home and alternate maps and every For fun map (funvote.rs
/// pick_fun drops a card this room doesn't play, by mini.rs plays and rotations.rs fun_map_ok). `funBots`: the For fun card as the TypeScript room draws it, bots counted as players and not holding a
/// card back (funvote.rs; tb-rooms' rooms keep their Eggball-only rule with bots: their bases never carry it).
fn local_vote(b: &mut Value, def: &Value, v: &Value) {
    let maps = &v["maps"];
    let of = |id: &str| if def["id"].as_str() == Some(id) { Some(def) } else { maps.get(id).filter(|d| d.is_object()) };
    let home = v["home"].as_str().unwrap_or("ctf");
    let mut ids: Vec<String> = vec![];
    let mut push = |id: &str| {
        if !ids.iter().any(|x| x == id) && of(id).is_some() {
            ids.push(id.to_string());
        }
    };
    push(def["id"].as_str().unwrap_or(""));
    let mut rotations = Map::new();
    for r in v["rotations"].as_array().map_or(&[][..], |a| a.as_slice()) {
        if let Some(k) = r[0].as_str() {
            let list = strs(&r[1]);
            list.iter().for_each(|id| push(id));
            rotations.insert(k.to_string(), json!(list));
        }
    }
    let alt = strs(&v["alt"]);
    alt.iter().for_each(|id| push(id));
    let fun = &v["fun"];
    if fun.is_object() {
        for l in ["minis", "modes"] {
            for e in fun[l].as_array().map_or(&[][..], |a| a.as_slice()) {
                if let Some(id) = e[0].as_str() {
                    push(id);
                }
            }
        }
    }
    let mut catalog = Map::new();
    for id in &ids {
        let d = of(id).unwrap();
        catalog.insert(id.clone(), json!({ "map": d, "puKinds": powerups_for(None, gravity_of(d), &d["powerups"]), "mode": queue_of(d) }));
    }
    if matches!(home, "egg" | "boost") {
        b["queue"] = json!(home);
    }
    b["rotation"] = json!([def["id"]]);
    b["rotations"] = Value::Object(rotations);
    b["catalog"] = Value::Object(catalog);
    b["mixLine"] = json!(true);
    b["altRotation"] = json!(alt);
    if fun.is_object() {
        b["funMaps"] = json!({ "minis": fun["minis"], "modes": fun["modes"] });
        b["funPick"] = json!(true);
        b["funBots"] = json!(true);
    }
}

/// What trace-record.ts's PLAYS, MINIS_PLAYED and raceOk let into a line's catalog as For fun cards (the modes and
/// mini-games tb-rooms plays, a Race map only on the tiles and bands it builds)
const PLAYS: [&str; 6] = ["egg", "disc", "rally", "infect", "trails", "race"];
const MINIS_PLAYED: [&str; 35] = ["dungeon", "bossfight", "keepaway", "freeze", "gold", "chairs", "paint", "memory", "potato", "redlight", "spleef", "hockey", "dodge", "wisp", "koth", "joust", "survival", "simon", "tilt", "hoops", "volley", "heavyweights", "jugg", "gungame", "arrows", "deatharrows", "ledgearrows", "boostball", "skate", "herd", "curling", "bowling", "cannons", "sandvolley", "watervolley"];
const RS_TILES: &str = ".i# 7913=~&$rbRBomn@xgkUIJKhj*Y%[]()±pQ><^vAFZXu6482fyla§O";
fn plays_map(d: &Value) -> bool {
    let mode = d["mode"].as_str().unwrap_or("");
    let race_ok = mode != "race"
        || (d["objects"].as_array().map_or(true, |a| a.iter().all(|o| o["kind"] == "band" && !(o["layer"].as_f64().unwrap_or(0.0) > 0.0)))
            && d["tiles"].as_array().map_or(true, |rows| rows.iter().all(|row| row.as_str().unwrap_or("").chars().all(|c| RS_TILES.contains(c)))));
    (PLAYS.contains(&mode) && race_ok) || (mode == "mini" && MINIS_PLAYED.contains(&d["mini"].as_str().unwrap_or("")))
}

struct Line {
    rotation: &'static str,
    map: &'static str,
    team: u32,
    time: u32,
    caps: u32,
    mercy: u32,
    mix: bool,
    egg: bool,
    human: bool,
}
fn line_of(name: &str) -> Option<Line> {
    let l = |rotation, map, team, time, caps, mercy, mix, egg, human| Line { rotation, map, team, time, caps, mercy, mix, egg, human };
    Some(match name {
        "ctf" => l("ctf", "fm-split-rail", 4, 6, 0, 3, true, true, false),
        "duel" => l("duel", "tp-duel", 1, 3, 3, 0, false, false, true),
        "egg6" => l("egg6", "stadium", 6, 6, 0, 3, false, false, false),
        "knock" => l("knock", "halo", 4, 6, 0, 3, false, false, false),
        "boost" => l("boost", "mini-boostball", 3, 6, 0, 3, true, false, false),
        "egg" => l("egg", "stadium", 6, 6, 0, 3, true, true, false),
        "mini" => l("mini", "mini-courtyard", 2, 6, 0, 3, false, false, false),
        "ofm" => l("ofm", "tp-open-field-masters", 1, 2, 0, 0, false, false, true),
        "gravity" => l("gravity", "pogo-park", 4, 6, 0, 3, false, false, false),
        _ => return None,
    })
}
pub const LINES: [&str; 9] = ["ctf", "duel", "egg6", "knock", "boost", "egg", "mini", "ofm", "gravity"];

fn strs(v: &Value) -> Vec<String> {
    v.as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
}

pub fn line(name: &str, data: &Value) -> Result<Value, String> {
    let ln = line_of(name).ok_or_else(|| format!("no line {name}"))?;
    let maps = &data["maps"];
    let map_of = |id: &str| -> Result<&Value, String> { maps.get(id).filter(|d| d.is_object()).ok_or_else(|| format!("no built-in map {id}")) };
    let def = map_of(ln.map)?;
    let rot = |k: &str| strs(&data["rotations"][k]);
    let (mut s, _) = constructed(def, "t", false, Some(&json!({ "teamSize": ln.team, "timeLimitMin": ln.time, "capLimit": ln.caps, "mercy": ln.mercy, "bots": false, "botLevel": "expert" })));
    s["mapId"] = def["id"].clone();
    let queue = if ln.mix || matches!(ln.rotation, "duel" | "ofm" | "gravity" | "egg6" | "knock" | "mini") { ln.rotation.to_string() } else { format!("rs-{}", ln.rotation) };
    let room_name = match ln.rotation { "duel" => "Duel", "ofm" => "OFM", _ => "t" };
    let rotation = rot(ln.rotation);
    let keys_of = if ln.mix { data["lineOf"][ln.rotation].as_str().unwrap_or(ln.rotation).to_string() } else { ln.rotation.to_string() };
    let mut rotations = Map::new();
    for k in strs(&data["lineKeys"][keys_of.as_str()]) {
        rotations.insert(k.clone(), json!(rot(&k)));
    }
    // (the For fun cards' maps tb-rooms plays, other than Eggball's: with the Eggball card)
    let fun: Vec<String> = if ln.egg { data["funMaps"].as_array().map_or(vec![], |l| l.iter().flat_map(strs).collect()) } else { vec![] };
    let fun_played: Vec<String> = fun.into_iter().filter(|id| maps.get(id.as_str()).map_or(false, |d| plays_map(d) && queue_of(d) != "egg")).collect();
    let rust_minis = strs(&data["rustMiniGames"]);
    let mini_ask: Vec<String> = if ln.rotation == "mini" { strs(&data["miniShown"]).into_iter().filter(|id| maps.get(id.as_str()).map_or(false, |d| d["mode"] == "mini" && rust_minis.iter().any(|g| d["mini"] == g.as_str()))).collect() } else { vec![] };
    let flags: Vec<String> = [rot("ctf"), rot("nf")].concat();
    let mut ids: Vec<String> = vec![];
    let mut push = |id: &String| {
        if !ids.contains(id) {
            ids.push(id.clone());
        }
    };
    push(&def["id"].as_str().unwrap_or("").to_string());
    rotation.iter().for_each(&mut push);
    rotations.values().flat_map(strs).collect::<Vec<_>>().iter().for_each(&mut push);
    if ln.egg {
        rot("egg").iter().for_each(&mut push);
    }
    if ln.mix && matches!(ln.rotation, "egg" | "boost") {
        flags.iter().for_each(&mut push);
    }
    fun_played.iter().for_each(&mut push);
    mini_ask.iter().for_each(&mut push);
    let mut catalog = Map::new();
    for id in &ids {
        let d = map_of(id)?;
        catalog.insert(id.clone(), json!({ "map": d, "puKinds": powerups_for(None, gravity_of(d), &d["powerups"]), "mode": queue_of(d) }));
    }
    let mut b = json!({ "map": def, "players": [], "phys": phys_for(None), "timing": timing_for(None), "opt": parse(OPT), "planckSlop": PLANCK_SLOP, "thresh": parse(OPT)["restitutionThreshold"], "init": null, "seed0": 1, "flagReset": 0,
        "puKinds": powerups_for(None, gravity_of(def), &def["powerups"]), "puRollIn": PU_ENTER_ON, "puMystery": false, "timeLimitMin": ln.time, "capLimit": ln.caps, "mercy": ln.mercy, "fillTo": ln.team, "physFix": parse(PHYS_FIX), "settings": s, "isPrivate": false, "tick": 0, "t0": RECORDER_T0, "defaultEmotes": parse(DEFAULT_EMOTES), "rankedRoom": false });
    if matches!(queue.as_str(), "duel" | "ofm" | "gravity" | "egg6" | "egg" | "knock" | "boost" | "mini") {
        b["queue"] = json!(queue);
    }
    if queue == "mini" {
        let mut sizes = Map::new();
        for id in &ids {
            if let Some(n) = data["miniSizes"].get(id.as_str()) {
                sizes.insert(id.clone(), n.clone());
            }
        }
        b["miniSizes"] = Value::Object(sizes);
    }
    if ln.human {
        b["humanOnly"] = json!(true);
    }
    b["rotation"] = json!(rotation);
    b["rotations"] = Value::Object(rotations);
    b["catalog"] = Value::Object(catalog);
    let mm = &data["modeMaps"][ln.rotation];
    if mm.is_object() {
        let mut defs = Map::new();
        for (mode, _) in super::adminset::MODE_LABEL {
            let ids = if mm["rot"][mode].is_array() { strs(&mm["rot"][mode]) } else { strs(&mm["listed"][mode]) };
            for id in ids {
                if !b["catalog"].get(id.as_str()).is_some() && !defs.contains_key(&id) {
                    if let Ok(d) = map_of(&id) {
                        defs.insert(id.clone(), json!({ "map": d, "puKinds": powerups_for(None, gravity_of(d), &d["powerups"]), "mode": queue_of(d) }));
                    }
                }
            }
        }
        b["modeMaps"] = mm.clone();
        b["modeDefs"] = Value::Object(defs);
    }
    if ln.egg {
        let [m, o] = [&data["funMaps"][0], &data["funMaps"][1]];
        let minis: Vec<Value> = strs(m).into_iter().map(|id| json!([id, data["miniMost"].get(id.as_str()).cloned().unwrap_or(Value::Null)])).collect();
        let modes: Vec<Value> = strs(o).into_iter().map(|id| json!([id, maps[id.as_str()]["mode"]])).collect();
        b["funMaps"] = json!({ "minis": minis, "modes": modes });
    }
    if ln.mix {
        b["mixLine"] = json!(true);
        let alt: Vec<String> = if matches!(ln.rotation, "egg" | "boost") {
            let mut a: Vec<String> = vec![];
            for id in flags {
                if !a.contains(&id) {
                    a.push(id);
                }
            }
            a
        } else {
            rot("egg")
        };
        b["altRotation"] = json!(alt);
    }
    // (the room info as the recorder's room has it: id trace-<map>, no code, no region set (''))
    let mut room = Room::from_map(def, &{
        let mut x = b.clone();
        x["init"] = json!({ "room": {} });
        x["humanOnly"] = json!(true);
        x
    }, &[]).map_err(|e| e.to_string())?;
    room.settings = b["settings"].clone();
    let room_info = info(&room, &format!("trace-{}", ln.map), &Value::Null, room_name, "");
    drop_room(room);
    b["init"] = json!({ "t": "init", "you": -1, "tick": 0, "room": room_info, "map": def, "players": [], "state": null, "feats": [] });
    Ok(b)
}

pub fn served(base: &Value) -> Value {
    let mut out = Map::new();
    for (k, v) in base.as_object().into_iter().flatten() {
        match k.as_str() {
            "shapes" | "features" | "marsSpawn" | "seed" => {}
            "players" => {
                out.insert(k.clone(), json!([]));
            }
            "init" => {
                let mut i = v.clone();
                for (ik, iv) in [("you", json!(-1)), ("players", json!([])), ("state", Value::Null), ("feats", json!([]))] {
                    if i.get(ik).is_some() {
                        i[ik] = iv;
                    }
                }
                out.insert(k.clone(), i);
            }
            _ => {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    Value::Object(out)
}

/// Two bases play the same on a server: for every map in `a`'s catalog (and its own map), a public room as `tb-rooms
/// serve` opens one from each (net.rs: people only, or with its bots filling the seats; the map's powerups, its id, a
/// mini-game's seats), three people joined and their init (session.rs init_msg on each base's init, the room's info),
/// then `ticks` steps with the same keys: every tick's snapshot body and every message to everyone (TickOut) the same.
/// The rooms played, or the first difference.
pub fn same(a: &Value, b: &Value, ticks: u32) -> Result<usize, String> {
    use crate::session::{init_msg, room_info, Sent, TickOut};
    let mut ids: Vec<String> = a["catalog"].as_object().map_or(vec![], |c| c.keys().cloned().collect());
    if let Some(id) = a["map"]["id"].as_str().filter(|id| !ids.iter().any(|x| x == id)) {
        ids.insert(0, id.to_string());
    }
    let open = |js: &Value, id: &str, bots: bool| -> Room {
        let mut base = js.clone();
        base["humanOnly"] = json!(!bots);
        let map = match js["catalog"].get(id) {
            Some(e) => {
                base["puKinds"] = e["puKinds"].clone();
                base["settings"]["mapId"] = e["map"]["id"].clone();
                if base["queue"].as_str() == Some("mini") {
                    if let Some(n) = base["miniSizes"][id].as_u64() {
                        base["settings"]["teamSize"] = json!(n);
                    }
                }
                e["map"].clone()
            }
            None => js["map"].clone(),
        };
        Room::from_map(&map, &base, &[]).expect("map engine")
    };
    let mut n = 0;
    for id in &ids {
        for bots in [false, true] {
            let (mut ra, mut rb) = (open(a, id, bots), open(b, id, bots));
            let (mut sa, mut sb) = (Sent::default(), Sent::default());
            let mut pids = vec![];
            for (k, team) in [1u8, 2, 1].into_iter().enumerate() {
                let name = format!("P{k}");
                let (ga, gb) = (ra.join_as(&name, None, Some(team), None, false, None), rb.join_as(&name, None, Some(team), None, false, None));
                if ga != gb {
                    return Err(format!("{id} (bots {bots}): join {k}: {ga:?} | {gb:?}"));
                }
                let Ok(pid) = ga else { continue };
                pids.push(pid);
                let info = |r: &Room| room_info("pub-wnam-ctf-1", r, "wnam", Some("Dedicated"));
                let (mut ia, mut ib) = (a["init"].clone(), b["init"].clone());
                init_msg(&mut ia, &mut ra, pid, &info);
                init_msg(&mut ib, &mut rb, pid, &info);
                if ia.to_string() != ib.to_string() {
                    return Err(format!("{id} (bots {bots}): {name}'s init differs"));
                }
            }
            let mut seed = 0x9e37_79b9u32;
            for t in 0..ticks {
                for &pid in &pids {
                    seed ^= seed << 13;
                    seed ^= seed >> 17;
                    seed ^= seed << 5;
                    // (a new key set now and then, held between)
                    let keys = if t % 9 == 0 { seed & 0x7f } else { u32::MAX };
                    for r in [&mut ra, &mut rb] {
                        if let (Some(i), true) = (r.index_of(pid), keys != u32::MAX) {
                            r.heard_keys(i, keys);
                            r.players[i].keys = keys;
                        }
                    }
                }
                ra.step();
                rb.step();
                let (ta, tb) = (TickOut::make(&mut ra, &mut sa, false), TickOut::make(&mut rb, &mut sb, false));
                let (mut xa, mut xb) = (vec![], vec![]);
                ta.texts_all(&mut |m| xa.push(m.to_vec()));
                tb.texts_all(&mut |m| xb.push(m.to_vec()));
                if ta.body != tb.body || xa != xb {
                    return Err(format!("{id} (bots {bots}): tick {t}: the {} differs", if ta.body != tb.body { "snapshot" } else { "messages" }));
                }
            }
            n += 1;
            drop_room(ra);
            drop_room(rb);
        }
    }
    Ok(n)
}

fn read(path: &str) -> Value {
    let text = if path == "-" { std::io::read_to_string(std::io::stdin()).expect("stdin") } else { std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}")) };
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// `tb-rooms base consts | game | served <file> | <line> <maps.json>`: the constants (one JSON line), a page's game's
/// base per JSON spec line on stdin, a recorder's base in its served form, or a line's served base
pub fn run(args: &[String]) {
    let a = |i: usize| args.get(i).map(|s| s.as_str());
    match a(0) {
        Some("consts") => println!("{}", consts()),
        Some("game") => {
            for l in std::io::read_to_string(std::io::stdin()).expect("stdin").lines().filter(|l| !l.trim().is_empty()) {
                let spec: Value = serde_json::from_str(l).expect("a spec line");
                println!("{}", game(&spec));
            }
        }
        Some("served") => println!("{}", served(&read(a(1).expect("served <file>")))),
        Some("same-lines") => {
            // (two JSON-lines files of bases, line by line; every `every`th line)
            let ticks = a(3).and_then(|t| t.parse().ok()).unwrap_or(1200);
            let every: usize = a(4).and_then(|t| t.parse().ok()).unwrap_or(1);
            let (fa, fb) = (std::fs::read_to_string(a(1).expect("same-lines <a> <b>")).expect("a"), std::fs::read_to_string(a(2).expect("same-lines <a> <b>")).expect("b"));
            let (mut n, mut rooms, mut bad) = (0, 0, 0);
            for (k, (la, lb)) in fa.lines().zip(fb.lines()).enumerate().filter(|(k, _)| k % every == 0) {
                let (va, vb): (Value, Value) = (serde_json::from_str(la).expect("a line"), serde_json::from_str(lb).expect("b line"));
                n += 1;
                match same(&va, &vb, ticks) {
                    Ok(r) => rooms += r,
                    Err(e) => {
                        bad += 1;
                        println!("#{k}: differ: {e}");
                    }
                }
            }
            println!("{n} pairs: {} the same ({rooms} rooms, {ticks} ticks each), {bad} differ", n - bad);
            if bad > 0 {
                std::process::exit(1);
            }
        }
        Some("same") => {
            let ticks = a(3).and_then(|t| t.parse().ok()).unwrap_or(2400);
            match same(&read(a(1).expect("same <a> <b> [ticks]")), &read(a(2).expect("same <a> <b> [ticks]")), ticks) {
                Ok(n) => println!("the same: {n} rooms, {ticks} ticks each"),
                Err(e) => {
                    println!("differ: {e}");
                    std::process::exit(1);
                }
            }
        }
        Some(l) if LINES.contains(&l) => match line(l, &read(a(1).expect("base <line> <maps.json>"))) {
            Ok(b) => println!("{b}"),
            Err(e) => {
                warn_line!("base {l}: {e}");
                std::process::exit(1);
            }
        },
        _ => {
            warn_line!("usage: tb-rooms base consts | game < specs.jsonl | served <base.json> | same <a.json> <b.json> [ticks] | <{}> <maps.json>", LINES.join("|"));
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn map(name: &str) -> Value {
        serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
    }
    /// physFor and timingFor: Classic by default, TagBalls' own numbers, the sliders, Bounciness capped at 1, the timers
    /// all from the rules once one is set
    #[test]
    fn phys_and_timing() {
        let p = phys_for(None);
        assert_eq!((p["accel"].as_f64(), p["popRadius"].as_f64(), p["boostTo"].as_f64()), (Some(3.75), Some(3.5), Some(18.75)));
        let t = phys_for(Some(&json!({ "physics": 1 })));
        assert_eq!((t["popRadius"].as_f64(), t["boostTo"].as_f64(), t["popAll"].as_f64()), (Some(2.2), Some(0.0), Some(0.0)));
        let s = phys_for(Some(&json!({ "accel": 120, "bounce": 900, "superBoost": 0 })));
        assert_eq!((s["accel"].as_f64(), s["wallRestitution"].as_f64(), s["superBoost"].as_f64()), (Some(3.75 * 1.2), Some(1.0), Some(0.0)));
        assert_eq!(timing_for(None), parse(TIMING));
        assert_eq!(timing_for(Some(&json!({ "respawn": 5 })))["respawnTicks"], json!(300));
    }
    /// powerupsFor: a public game (no rules) never gives a pool's custom-only or opt-in kinds; a custom game's switch on
    /// gives an opt-in one
    #[test]
    fn powerups() {
        let pool = json!(["grip", "grapple", "swap", "blast"]);
        assert_eq!(powerups_for(None, false, &pool), vec!["grip", "blast"]);
        assert!(!powerups_for(None, false, &pool).contains(&"grapple"));
        assert!(powerups_for(Some(&json!({ "pu_swap": 1 })), false, &pool).contains(&"swap"));
        assert_eq!(powerups_for(None, false, &Value::Null), vec!["grip", "blast", "hunter", "freeze", "dash", "oil", "shock", "slowmo"]);
    }
    /// A page's game: rsBaseOf's parts in its order; a room opens from it and its init says the room's info; a private
    /// game on a map with its own game takes it, a public Eggball game plays to 10; a scenario's setup as data
    #[test]
    fn game_base() {
        let b = game(&json!({ "map": map("abgame-ctf.json"), "isPrivate": false }));
        let keys: Vec<&str> = b.as_object().unwrap().keys().map(|k| k.as_str()).collect();
        assert_eq!(keys, ["map", "players", "phys", "timing", "opt", "planckSlop", "thresh", "init", "seed", "seed0", "flagReset", "puKinds", "puRollIn", "puMystery", "timeLimitMin", "capLimit", "mercy", "fillTo", "physFix", "settings", "isPrivate", "tick", "defaultEmotes", "rankedRoom", "humanOnly"]);
        assert_eq!((b["init"]["room"]["engine"].as_str(), b["init"]["room"]["proto"].as_u64(), b["init"]["room"]["name"].as_str()), (Some("b3"), Some(PROTOCOL_VERSION as u64), Some("Practice")));
        let room = Room::from_map(&b["map"], &b, &[]).expect("map engine");
        drop_room(room);
        let p = game(&json!({ "map": map("abgame-ctf.json"), "isPrivate": true }));
        assert_eq!(p["lobby"], json!(true));
        assert_eq!(p["settings"]["gravityStyle"].is_string(), true);
        let e = game(&json!({ "map": map("egg-bank.json"), "isPrivate": false }));
        assert_eq!((e["settings"]["capLimit"].as_u64(), e["settings"]["mercy"].as_u64()), (Some(10), Some(0)));
        // A scenario's setup as data: the rules a private game is given after it is made (physFor, timingFor and the
        // settings' rules from them; a public game keeps none), and the settings asked of the constructor (under a
        // map's own game, as room.ts takeMapGame). (In this test: rooms made at once in two tests share the C module's
        // worlds and abort.)
        let sb = game(&json!({ "map": map("abgame-ctf.json"), "isPrivate": true, "rules": { "physics": 1, "respawn": 1 } }));
        assert_eq!(sb["phys"], phys_for(Some(&json!({ "physics": 1, "respawn": 1 }))));
        assert_eq!(sb["timing"], timing_for(Some(&json!({ "physics": 1, "respawn": 1 }))));
        assert_eq!(sb["settings"]["rules"]["physics"], json!(1));
        let pb = game(&json!({ "map": map("abgame-ctf.json"), "isPrivate": false, "rules": { "physics": 1 } }));
        assert_eq!(pb["phys"], phys_for(None));
        let asked = json!({ "timeLimitMin": 0.5, "capLimit": 0, "mercy": 0, "bots": false });
        let pt = game(&json!({ "map": map("arrows-ctf.json"), "isPrivate": true, "name": "Bot playtest", "asked": asked }));
        assert_eq!((pt["timeLimitMin"].as_f64(), pt["settings"]["bots"].as_bool(), pt["settings"]["title"].as_str()), (Some(0.5), Some(false), Some("Bot playtest")));
        let own = game(&json!({ "map": map("abgame-ctf.json"), "isPrivate": true, "asked": asked }));
        assert_eq!(own["timeLimitMin"].as_f64(), Some(1.0));
    }
    /// A public local game's end vote (local_vote): the 'any' line's parts from the page's data, the rest of the base
    /// as without it; a private game and a game without `vote` get none
    #[test]
    fn local_vote_parts() {
        let (ctf, egg) = (map("abgame-ctf.json"), map("egg-bank.json"));
        let (cid, eid) = (ctf["id"].as_str().unwrap().to_string(), egg["id"].as_str().unwrap().to_string());
        let mut maps = json!({ "x1": ctf, "x2": ctf, "m1": ctf, "f1": ctf });
        maps[eid.as_str()] = egg.clone();
        let vote = |home: &str| json!({ "home": home, "rotations": [["ctf", ["x1"]], ["nf", ["x2"]]], "alt": [eid], "fun": { "minis": [["m1", 4]], "modes": [["f1", "rally"]] }, "maps": maps });
        let plain = game(&json!({ "map": ctf, "isPrivate": false }));
        let mut b = game(&json!({ "map": ctf, "isPrivate": false, "vote": vote("ctf") }));
        assert_eq!((b["mixLine"].as_bool(), b["funPick"].as_bool(), b["funBots"].as_bool(), b["queue"].is_null()), (Some(true), Some(true), Some(true), true));
        assert_eq!(b["rotation"], json!([cid]));
        assert_eq!(b["rotations"], json!({ "ctf": ["x1"], "nf": ["x2"] }));
        assert_eq!(b["altRotation"], json!([eid]));
        assert_eq!(b["catalog"].as_object().unwrap().keys().cloned().collect::<Vec<_>>(), [cid.clone(), "x1".into(), "x2".into(), eid.clone(), "m1".into(), "f1".into()]);
        assert_eq!(b["funMaps"], json!({ "minis": [["m1", 4]], "modes": [["f1", "rally"]] }));
        for k in ["rotation", "rotations", "catalog", "mixLine", "altRotation", "funMaps", "funPick", "funBots"] {
            b.as_object_mut().unwrap().remove(k);
        }
        assert_eq!(b, plain);
        assert_eq!(game(&json!({ "map": egg, "isPrivate": false, "vote": vote("egg") }))["queue"], json!("egg"));
        let p = game(&json!({ "map": ctf, "isPrivate": true, "vote": vote("ctf") }));
        assert_eq!(p, game(&json!({ "map": ctf, "isPrivate": true })));
        let nf = game(&json!({ "map": ctf, "isPrivate": false, "vote": { "home": "ctf", "rotations": [], "alt": [], "fun": null, "maps": {} } }));
        assert_eq!((nf["funPick"].is_null(), nf["funBots"].is_null(), nf["mixLine"].as_bool()), (true, true, Some(true)));
    }
    /// The served form: the recording's setup out, the init's per-person parts emptied, the rest as it was
    #[test]
    fn served_form() {
        let b = json!({ "map": {}, "shapes": [1], "players": [{ "id": 1 }], "init": { "t": "init", "you": 1, "tick": 0, "room": { "id": "x" }, "players": [1], "state": {}, "feats": [1] }, "seed": 9, "seed0": 1, "features": [], "rotation": ["a"] });
        assert_eq!(served(&b).to_string(), r#"{"map":{},"players":[],"init":{"t":"init","you":-1,"tick":0,"room":{"id":"x"},"players":[],"state":null,"feats":[]},"seed0":1,"rotation":["a"]}"#);
    }
}
