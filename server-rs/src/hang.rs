use super::*;

const PET_PET_MS: f64 = 1500.0;
/// go-to: one go to another player's ball every this many ms per player
pub(crate) const GO_TO_MS: f64 = 2000.0;
pub(crate) const GO_TO_TAG_NEAR: f64 = 4.0;
const FETCH_MS: f64 = 3000.0;
const FETCH_RUN_MS: f64 = 4500.0;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// two-seats (tb-rooms net.rs seat_evict; World's seatKinds.ts): a place is a Hangout room, a home or someone's place;
    /// every other room is a game,
    /// by World's own rule (seatKinds.ts isPlaceRoom and seatKindOf: the room's report says `hang` or `place`, which
    /// hang_summary writes from these two, or World's room_configs.hangout, which makes this room one: hangrooms.rs
    /// make_hangout, make_place). A game on a Hangout-mode map, a Sandbox on one included, is a game
    pub fn seat_place(&self) -> bool {
        self.hangout || self.place_owner.is_some()
    }
    /// two-seats: a ranked seat, alone on its account: a ranked match's room (World's line), or a public game being
    /// rated now (ranked_live, what the room's report says as rankedLock and World's seat rule reads)
    pub fn seat_ranked(&self) -> bool {
        self.lr_on() || self.ranked_live()
    }
    /// two-seats: a ranked game in play, a match playing or a rated public game that counts (or will)
    pub fn ranked_in_play(&self) -> bool {
        (self.lr_on() && self.lr_live()) || self.ranked_live()
    }
    /// a Hangout game: the map's mode
    pub(crate) fn hang_on(&self) -> bool {
        self.map_def["mode"].as_str() == Some("hang")
    }
    pub(crate) fn go_to_ball(&mut self, i: usize, id: &Value) -> bool {
        let Some(id) = Some(super::msgs::js_number_of(id)).filter(|v| v.fract() == 0.0 && *v >= 0.0 && *v < 256.0).map(|v| v as u8) else { return false };
        let me = &self.players[i];
        if me.bot.is_some() || me.spare || me.team == 0 || !me.alive || me.h < 0 || me.carrying >= 0 || me.id == id {
            return false;
        }
        let Some(k) = self.idx(id) else { return false };
        let o = &self.players[k];
        if o.spare || o.team == 0 || !o.alive || o.h < 0 || o.pw.fl.floor != me.pw.fl.floor {
            return false;
        }
        let blocked = |a: &Player, b: &Player| b.ext.user_id.is_some_and(|u| a.ext.blocks.contains(&u));
        if blocked(me, o) || blocked(o, me) {
            return false;
        }
        let (by, now) = (me.id, self.now_ms);
        if self.hang_went.iter().any(|x| x.0 == by && now - x.1 < GO_TO_MS) {
            return false;
        }
        let tag_on = self.hang_on() && !self.hang_no_tag();
        let tags = |j: usize| self.may_tag(i, j) || self.may_tag(j, i);
        let tagger_near = |x: f64, y: f64| self.players.iter().enumerate().any(|(j, q)| j != i && q.alive && q.h >= 0 && q.team != 0 && !q.spare && q.pw.fl.floor == me.pw.fl.floor && tags(j) && { let b = self.sim.body(q.h); js_hypot(b.px - x, b.py - y) < GO_TO_TAG_NEAR });
        if tag_on {
            let (mx, my) = { let b = self.sim.body(me.h); (b.px, b.py) };
            if tags(k) || tagger_near(mx, my) {
                return false;
            }
        }
        let l = o.pw.fl.floor;
        let b = self.sim.body(o.h);
        let (tx, ty) = (b.px, b.py);
        let (x, y) = self.clear_spot_as(i, tx, ty, l, true);
        // (no free spot within reach: clear_spot gives the ball's own centre back; staying put beats landing on it)
        if !self.balls_on_as(i, x, y, self.radius_of(i), 0.05, l, true).is_empty() || !self.spawn_clear_z(i, x, y, false, self.radius_of(i), false, l) {
            return false;
        }
        if tag_on && tagger_near(x, y) {
            return false;
        }
        self.hang_went.retain(|x| x.0 != by);
        self.hang_went.push((by, now));
        let h = self.players[i].h;
        self.sim.set_transform(h, x, y, 0.0);
        self.sim.set_velocity(h, 0.0, 0.0);
        self.sim.set_angular_velocity(h, 0.0);
        self.players[i].ppx = x;
        self.players[i].ppy = y;
        true
    }
    /// Hangout.countdown: no countdown to sit through, straight in
    pub(crate) fn hang_countdown(&mut self) {
        if self.hang_on() {
            self.phase_ends = self.tick + 1;
        }
    }
    /// Hangout.start: no clock, it runs until everyone leaves or the host ends it
    pub(crate) fn hang_start(&mut self) {
        if self.hang_on() {
            self.phase_ends = 0;
        }
    }
    /// Hangout.touch: handled (nobody pops) unless a private game's rule Tagging is On (ruleValue(rules, 'tagging') 1)
    pub(crate) fn hang_no_tag(&self) -> bool {
        self.hang_on() && (!self.is_private || super::rules::value(&self.settings["rules"], "tagging") != 1.0)
    }
    /// Hangout.winner: a draw, always
    pub(crate) fn hang_winner(&self) -> Option<u8> {
        self.hang_on().then_some(0)
    }
    pub(crate) fn hang_pet(&mut self, i: usize, msg: &Value) {
        let p = &self.players[i];
        if !self.hang_on() || p.bot.is_some() || p.ext.muted_until > self.now_ms {
            return;
        }
        let by = p.id;
        let Some(id) = Some(super::msgs::js_number_of(&msg["id"])).filter(|v| v.fract() == 0.0 && *v >= -256.0 && *v < 256.0) else { return };
        let oid: i16 = if id < 0.0 {
            if !self.map_def["place"]["pets"].get((-1.0 - id) as usize).map_or(false, |x| crate::objects::truthy(x)) {
                return;
            }
            id as i16
        } else {
            let Some(o) = self.players.iter().find(|q| q.id as f64 == id) else { return };
            if o.ext.pet.is_none() || o.spare {
                return;
            }
            o.id as i16
        };
        let now = self.now_ms;
        let at = self.hang_petted.iter().find(|x| x.0 == by).map_or(0.0, |x| x.1);
        if now - at < PET_PET_MS {
            return;
        }
        self.hang_petted.retain(|x| x.0 != by);
        self.hang_petted.push((by, now));
        self.events.push(Event::Petted { id: oid, by });
    }
    pub(crate) fn hang_fetch(&mut self, i: usize, msg: &Value) {
        let p = &self.players[i];
        if !self.hang_on() || p.bot.is_some() || p.ext.muted_until > self.now_ms {
            return;
        }
        let by = p.id;
        let Some(id) = msg["id"].as_f64().filter(|v| v.fract() == 0.0 && *v < 0.0 && *v >= -256.0) else { return };
        if !self.map_def["place"]["pets"].get((-1.0 - id) as usize).map_or(false, |x| crate::objects::truthy(x)) {
            return;
        }
        let (Some(x), Some(y)) = (msg["x"].as_f64().filter(|v| v.is_finite()), msg["y"].as_f64().filter(|v| v.is_finite())) else { return };
        let rows = self.map_def["tiles"].as_array().map_or(&[][..], |a| a.as_slice());
        let h = rows.len() as f64;
        let w = rows.first().and_then(|r| r.as_str()).map_or(0, |r| r.chars().count()) as f64;
        if w < 2.0 || h < 2.0 {
            return;
        }
        let eighth = |v: f64| (v * 8.0).round() / 8.0;
        let (x, y) = (eighth(x.clamp(1.0, w - 1.0)), eighth(y.clamp(1.0, h - 1.0)));
        let (now, oid) = (self.now_ms, id as i16);
        let thrown = self.hang_fetched.iter().find(|q| q.0 == by).map_or(f64::NEG_INFINITY, |q| q.1);
        let ran = self.hang_fetch_pets.iter().find(|q| q.0 == oid).map_or(f64::NEG_INFINITY, |q| q.1);
        if now - thrown < FETCH_MS || now - ran < FETCH_RUN_MS {
            return;
        }
        self.hang_fetched.retain(|q| q.0 != by);
        self.hang_fetched.push((by, now));
        self.hang_fetch_pets.retain(|q| q.0 != oid);
        self.hang_fetch_pets.push((oid, now));
        self.events.push(Event::Fetched { id: oid, by, x, y });
    }
}

#[cfg(test)]
mod tests {
    use super::super::*;
    use serde_json::json;
    fn place() -> (Room, [u8; 3]) {
        let mut map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/bi-hangout.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        map["place"] = json!({ "pets": [{ "kind": "cat" }, null, { "kind": "dog" }] });
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }, { "name": "C", "team": 1 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2, 1]).expect("map engine");
        assert!(room.hang_on());
        // (people, all three: the base file's second seat is a bot)
        for p in room.players.iter_mut() {
            p.bot = None;
        }
        room.now_ms = 100_000.0;
        let ids = [room.players[0].id, room.players[1].id, room.players[2].id];
        (room, ids)
    }
    /// place() with every ball in play
    fn live() -> (Room, [u8; 3]) {
        let (mut room, ids) = place();
        room.phase = crate::room::PHASE_PLAYING;
        for _ in 0..600 {
            if room.players.iter().all(|p| p.h >= 0 && p.alive) {
                break;
            }
            room.step();
        }
        assert!(room.players.iter().all(|p| p.h >= 0 && p.alive));
        (room, ids)
    }
    fn at(room: &Room, id: u8) -> (f64, f64) {
        let b = room.sim.body(room.players[room.idx(id).unwrap()].h);
        (b.px, b.py)
    }
    fn gap(room: &Room, a: u8, b: u8) -> f64 {
        let ((ax, ay), (bx, by)) = (at(room, a), at(room, b));
        ((ax - bx).powi(2) + (ay - by).powi(2)).sqrt()
    }

    /// go-to: A's ball lands beside B's, stopped, touching no ball; the refusals (self, nobody, a fraction, a string,
    /// too soon, a block either way, A watching, a non-Hangout room) leave A where it was
    #[test]
    fn go_to_a_player() {
        let (mut room, [a, b, c]) = live();
        let r = room.radius_of(room.idx(a).unwrap()) + room.radius_of(room.idx(b).unwrap());
        assert!(gap(&room, a, b) > r + 2.5, "start apart: {}", gap(&room, a, b));
        let still = |room: &mut Room, m: Value| {
            let was = at(room, a);
            room.on_message(a, &m);
            assert_eq!(at(room, a), was, "{m}");
        };
        for m in [json!({ "t": "goTo", "id": a }), json!({ "t": "goTo", "id": 200 }), json!({ "t": "goTo", "id": 1.5 }), json!({ "t": "goTo", "id": "x" }), json!({ "t": "goTo" })] {
            still(&mut room, m);
        }
        room.on_message(a, &json!({ "t": "goTo", "id": b }));
        let d = gap(&room, a, b);
        assert!(d >= r && d <= r + 2.0 + 0.3, "beside B: {d} (radii {r})");
        let ai = room.idx(a).unwrap();
        let v = room.sim.body(room.players[ai].h);
        assert_eq!((v.vx, v.vy), (0.0, 0.0), "stopped");
        assert!(room.balls_on(ai, at(&room, a).0, at(&room, a).1, room.radius_of(ai), 0.05, 0).is_empty(), "touching no ball");
        // (too soon, then after GO_TO_MS to C)
        room.now_ms += super::GO_TO_MS - 1.0;
        still(&mut room, json!({ "t": "goTo", "id": c }));
        room.now_ms += 1.0;
        room.on_message(a, &json!({ "t": "goTo", "id": c }));
        assert!(gap(&room, a, c) <= r + 2.3, "beside C");
        // (a block either way: C's account is 3, A's 1)
        for (who, blocks) in [(a, 3), (c, 1)] {
            let (mut room, _) = live();
            for (k, p) in room.players.iter_mut().enumerate() {
                p.ext.user_id = Some(1 + k as i64);
            }
            let w = room.idx(who).unwrap();
            room.players[w].ext.blocks = vec![blocks];
            let was = at(&room, a);
            room.on_message(a, &json!({ "t": "goTo", "id": c }));
            assert_eq!(at(&room, a), was, "blocked by {who}");
            room.on_message(a, &json!({ "t": "goTo", "id": b }));
            assert_ne!(at(&room, a), was, "control: B blocked nobody");
        }
        // (A watching: nothing)
        let (mut room, _) = live();
        let ai = room.idx(a).unwrap();
        room.players[ai].team = 0;
        assert!(!room.go_to_ball(ai, &json!(b)));
        // (not a Hangout: the message does nothing; the room info says gt only in a Hangout)
        let (mut room, _) = live();
        assert_eq!(crate::session::room_info("r", &room, "local", None)["gt"], json!(1));
        room.map_def["mode"] = json!("ctf");
        assert!(crate::session::room_info("r", &room, "local", None).get("gt").is_none());
        let was = at(&room, a);
        room.on_message(a, &json!({ "t": "goTo", "id": b }));
        assert_eq!(at(&room, a), was, "not a Hangout");
    }
    /// a private Hangout with these rules
    fn private_with(rules: Value) -> (Room, [u8; 3]) {
        let (mut room, ids) = live();
        room.is_private = true;
        room.set_rules(rules.as_object().unwrap().clone());
        (room, ids)
    }
    #[test]
    fn go_to_not_past_the_sandbox_tools() {
        for sandbox in [false, true] {
            let (mut room, [a, b, c]) = private_with(json!({}));
            room.next.host_id = c;
            if sandbox {
                room.sandbox_start();
                room.phase = crate::room::PHASE_PLAYING;
                for _ in 0..300 {
                    if room.players.iter().all(|p| p.h >= 0 && p.alive) {
                        break;
                    }
                    room.step();
                }
                room.sandbox.as_mut().unwrap().tools = false;
            }
            room.now_ms += 5000.0;
            let was = at(&room, a);
            room.on_message(a, &json!({ "t": "goTo", "id": b }));
            assert_eq!(at(&room, a) != was, !sandbox, "sandbox {sandbox}");
        }
    }
    #[test]
    fn go_to_a_teammate_lands_beside() {
        let (mut room, [a, _, c]) = private_with(json!({ "collide": 3 }));
        let (ai, ci) = (room.idx(a).unwrap(), room.idx(c).unwrap());
        assert!(room.passes(ai, ci), "control: A and C pass through each other (balls_on skips C)");
        room.now_ms += 5000.0;
        assert!(room.go_to_ball(ai, &json!(c)));
        let r = room.radius_of(ai) + room.radius_of(ci);
        let d = gap(&room, a, c);
        assert!(d >= r && d <= r + 2.3, "beside C, not on it: {d} (radii {r})");
    }
    #[test]
    fn go_to_no_tag_dodge() {
        // (A and its teammate T from the base, E the first ball of the other team)
        let pick = |room: &Room, a: u8| {
            let ta = room.players[room.idx(a).unwrap()].team;
            let t = room.players.iter().find(|p| p.id != a && p.team == ta && p.alive).unwrap().id;
            let e = room.players.iter().find(|p| p.team != ta && p.team != 0 && p.alive).unwrap().id;
            (t, e)
        };
        let (mut room, [a, _, _]) = private_with(json!({}));
        assert!(room.hang_no_tag());
        let (_, e) = pick(&room, a);
        let ai = room.idx(a).unwrap();
        room.now_ms += 5000.0;
        assert!(room.go_to_ball(ai, &json!(e)), "control: Tagging Off");
        let (mut room, [a, _, _]) = private_with(json!({ "tagging": 1 }));
        assert!(!room.hang_no_tag());
        let (t, e) = pick(&room, a);
        let (ai, ei) = (room.idx(a).unwrap(), room.idx(e).unwrap());
        assert!(room.may_tag(ai, ei));
        room.now_ms += 5000.0;
        assert!(!room.go_to_ball(ai, &json!(e)), "onto a ball of the other team");
        // (E beside A: no going away from it)
        let (ax, ay) = at(&room, a);
        let h = room.players[ei].h;
        room.sim.set_transform(h, ax + 1.5, ay, 0.0);
        assert!(!room.go_to_ball(ai, &json!(t)), "away from a ball that could tag A");
        // (the other team out of play: to the teammate)
        let ta = room.players[ai].team;
        for p in room.players.iter_mut().filter(|p| p.team != ta) {
            p.alive = false;
        }
        assert!(room.go_to_ball(ai, &json!(t)), "to a teammate, nobody near");
    }
    /// a clear spot for ball `i` `d` tiles from (cx, cy), at least `far` from each of `away`
    fn spot_at(room: &Room, i: usize, (cx, cy): (f64, f64), d: f64, away: &[(f64, f64)], far: f64) -> Option<(f64, f64)> {
        let r = room.radius_of(i);
        (0..64).map(|k| k as f64 * std::f64::consts::TAU / 64.0).map(|g| (cx + d * g.cos(), cy + d * g.sin())).find(|&(x, y)| room.spawn_clear_z(i, x, y, true, r, false, 0) && away.iter().all(|&(ax, ay)| js_hypot(x - ax, y - ay) >= far))
    }
    #[test]
    fn go_to_not_beside_a_tagger() {
        for near in [true, false] {
            let (mut room, [a, _, _]) = private_with(json!({ "tagging": 1 }));
            let ai = room.idx(a).unwrap();
            let ta = room.players[ai].team;
            let t = room.players.iter().find(|p| p.id != a && p.team == ta && p.alive).unwrap().id;
            let e = room.players.iter().find(|p| p.team != ta && p.team != 0 && p.alive).unwrap().id;
            let (ti, ei) = (room.idx(t).unwrap(), room.idx(e).unwrap());
            assert!(room.may_tag(ai, ei) && !room.may_tag(ai, ti));
            // (only A, T and E in play; A at least 12 tiles from T, E `d` tiles from T and over GO_TO_TAG_NEAR + 1 from A)
            for p in room.players.iter_mut().filter(|p| ![a, t, e].contains(&p.id)) {
                p.alive = false;
            }
            let tp = at(&room, t);
            let ap = (12..30).find_map(|d| spot_at(&room, ai, tp, d as f64, &[], 0.0)).expect("a spot for A");
            let ep = spot_at(&room, ei, tp, if near { 2.0 } else { 7.0 }, &[ap], crate::room::hang::GO_TO_TAG_NEAR + 1.0).expect("a spot for E");
            for (k, (x, y)) in [(ai, ap), (ei, ep)] {
                let h = room.players[k].h;
                room.sim.set_transform(h, x, y, 0.0);
                room.sim.set_velocity(h, 0.0, 0.0);
            }
            room.now_ms += 5000.0;
            let went = room.go_to_ball(ai, &json!(t));
            assert_eq!(went, !near, "E {} tiles from T", if near { 2 } else { 7 });
            if went {
                assert!(gap(&room, a, e) >= crate::room::hang::GO_TO_TAG_NEAR, "landed {} from E", gap(&room, a, e));
            }
        }
    }
    fn fetched(room: &mut Room) -> Vec<String> {
        room.events.drain(..).filter(|e| matches!(e, Event::Fetched { .. })).filter_map(|e| event_json(&e)).collect()
    }
    /// petFetch: the throw everyone in the place sees, inside the map and in 1/8 tiles; the refusals change nothing
    #[test]
    fn pet_fetch() {
        let (mut room, [a, b, c]) = place();
        let (w, h) = (50.0, 34.0);
        assert_eq!((room.map_def["tiles"].as_array().unwrap().len(), room.map_def["tiles"][0].as_str().unwrap().len()), (h as usize, w as usize));
        for m in [json!({ "id": 0, "x": 5, "y": 5 }), json!({ "id": a, "x": 5, "y": 5 }), json!({ "id": -2, "x": 5, "y": 5 }), json!({ "id": -4, "x": 5, "y": 5 }), json!({ "id": -1.5, "x": 5, "y": 5 }), json!({ "id": -1, "x": "5", "y": 5 }), json!({ "id": -1, "y": 5 }), json!({ "id": -1, "x": 5, "y": null }), json!({ "id": "-1", "x": 5, "y": 5 }), json!({ "x": 5, "y": 5 })] {
            let mut m = m;
            m["t"] = json!("petFetch");
            room.on_message(a, &m);
            assert!(fetched(&mut room).is_empty(), "{m}");
        }
        assert!(room.hang_fetched.is_empty() && room.hang_fetch_pets.is_empty());
        // (accepted: rounded to the nearest 1/8 tile)
        room.on_message(a, &json!({ "t": "petFetch", "id": -1, "x": 5.52, "y": 4.2 }));
        assert_eq!(fetched(&mut room), [format!("{{\"k\":\"fetched\",\"id\":-1,\"by\":{a},\"x\":5.5,\"y\":4.25}}")]);
        room.now_ms += 2999.0;
        room.on_message(a, &json!({ "t": "petFetch", "id": -3, "x": 9, "y": 9 }));
        assert!(fetched(&mut room).is_empty());
        room.now_ms += 1.0;
        room.on_message(a, &json!({ "t": "petFetch", "id": -3, "x": 900, "y": -7 }));
        assert_eq!(fetched(&mut room), [format!("{{\"k\":\"fetched\",\"id\":-3,\"by\":{a},\"x\":{},\"y\":1}}", w - 1.0)]);
        room.on_message(b, &json!({ "t": "petFetch", "id": -1, "x": 3, "y": 3 }));
        assert!(fetched(&mut room).is_empty());
        assert!(room.hang_fetched.iter().all(|q| q.0 != b));
        // (b at FETCH_RUN_MS: accepted; then b's clamp on the low side and y's high one)
        room.now_ms += 1500.0;
        room.on_message(b, &json!({ "t": "petFetch", "id": -1, "x": -3, "y": 1e9 }));
        assert_eq!(fetched(&mut room), [format!("{{\"k\":\"fetched\",\"id\":-1,\"by\":{b},\"x\":1,\"y\":{}}}", h - 1.0)]);
        assert_eq!((room.hang_fetched.len(), room.hang_fetch_pets.len()), (2, 2));
        // (a bot, a muted player: refused)
        room.now_ms += 10_000.0;
        let k = room.players.iter().position(|p| p.id == c).unwrap();
        room.players[k].ext.muted_until = room.now_ms + 1.0;
        room.on_message(c, &json!({ "t": "petFetch", "id": -1, "x": 3, "y": 3 }));
        assert!(fetched(&mut room).is_empty());
        room.players[k].ext.muted_until = 0.0;
        room.players[k].bot = Some("bot".into());
        room.on_message(c, &json!({ "t": "petFetch", "id": -1, "x": 3, "y": 3 }));
        assert!(fetched(&mut room).is_empty());
        room.players[k].bot = None;
        room.on_message(c, &json!({ "t": "petFetch", "id": -1, "x": 3.06, "y": 3.07 }));
        assert_eq!(fetched(&mut room), [format!("{{\"k\":\"fetched\",\"id\":-1,\"by\":{c},\"x\":3,\"y\":3.125}}")]);
        // (not a Hangout map: nothing)
        room.now_ms += 10_000.0;
        room.map_def["mode"] = json!("ctf");
        room.on_message(a, &json!({ "t": "petFetch", "id": -1, "x": 3, "y": 3 }));
        assert!(fetched(&mut room).is_empty());
    }
    /// the Hangout maps a Rust room plays (maps/bi-*.json: snapshots of the built-in ones): those whose pieces it plays
    #[test]
    fn hangout_maps() {
        let read = |n: &str| serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(format!("{}/maps/bi-{n}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        for (n, plays) in [("hang-cave", true), ("hang-arena", true), ("hangout-rink", true), ("hangout-park", true), ("hangout", true), ("hang-park", true)] {
            assert_eq!(crate::room::rotations::mode_playable(&read(n)), plays, "{n}");
        }
    }
}
