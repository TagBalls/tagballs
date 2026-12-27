use super::*;

/// a door id as the join may carry it (shared/world.ts DOOR_ID: lowercase letters, digits and dashes, 1 to 24)
pub fn door_id_ok(s: &str) -> bool {
    (1..=24).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// a world map: one with doors (its Hangout room has no map vote: hangrooms.rs make_hangout)
pub fn has_doors(map: &serde_json::Value) -> bool {
    map["doors"].as_array().is_some_and(|d| !d.is_empty())
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the middle of the floor tile beside door `id`, on its `out` side (tile units), if this map has that door
    pub(crate) fn door_spot(&self, id: &str) -> Option<(f64, f64)> {
        let d = self.map_def["doors"].as_array()?.iter().find(|d| d["id"].as_str() == Some(id))?;
        let at = d["at"].as_array()?;
        let (x, y) = (at.first()?.as_f64()?, at.get(1)?.as_f64()?);
        let (dx, dy) = match d["out"].as_str() {
            Some("n") => (0.0, -1.0),
            Some("e") => (1.0, 0.0),
            Some("w") => (-1.0, 0.0),
            _ => (0.0, 1.0),
        };
        Some((x + dx + 0.5, y + dy + 0.5))
    }
    /// a join through a door: a Hangout room's player (not a spectator) is put beside it, now if the ball is in play,
    /// else at its first spawn
    pub fn door_arrive(&mut self, i: usize, id: &str) {
        if !self.hang_on() || !door_id_ok(id) || self.players[i].team == 0 {
            return;
        }
        let Some(at) = self.door_spot(id) else { return };
        let h = self.players[i].h;
        if h < 0 || !self.players[i].alive {
            self.players[i].next_spawn = Some(at);
            return;
        }
        let (x, y) = self.clear_spot(i, at.0, at.1, 0);
        self.sim.set_transform(h, x, y, 0.0);
        self.sim.set_velocity(h, 0.0, 0.0);
        self.sim.set_angular_velocity(h, 0.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn room(doors: bool) -> Room {
        let mut map: Value = serde_json::from_str(include_str!("../maps/bi-hangout-rink.json")).unwrap();
        map["mode"] = json!("hang");
        if doors {
            map["doors"] = json!([{ "id": "plaza", "at": [10, 10], "out": "e", "to": { "map": "world-plaza", "door": "garden" } }]);
        }
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }]);
        base["fillTo"] = json!(1);
        let mut room = Room::from_map(&map, &base, &[1]).expect("map engine");
        room.phase = crate::room::PHASE_PLAYING;
        for _ in 0..600 {
            if room.players[0].h >= 0 && room.players[0].alive {
                break;
            }
            room.step();
        }
        room
    }

    /// world-door: a join through a door lands beside it on its out side; an unknown door, a bad id, a map without
    /// doors or a spectator: the ball stays where the room put it
    #[test]
    fn door_arrival() {
        let mut r = room(true);
        assert_eq!(r.door_spot("plaza"), Some((11.5, 10.5)));
        assert_eq!(r.door_spot("nope"), None);
        let h = r.players[0].h;
        assert!(h >= 0, "no ball");
        let before = { let b = r.sim.body(h); (b.px, b.py) };
        r.door_arrive(0, "Bad Id");
        r.door_arrive(0, "nope");
        assert_eq!({ let b = r.sim.body(h); (b.px, b.py) }, before);
        r.door_arrive(0, "plaza");
        let (x, y) = { let b = r.sim.body(h); (b.px, b.py) };
        assert!((x - 11.5).abs() < 2.1 && (y - 10.5).abs() < 2.1, "landed at {x},{y}");
        let mut plain = room(false);
        let h2 = plain.players[0].h;
        let b2 = { let b = plain.sim.body(h2); (b.px, b.py) };
        plain.door_arrive(0, "plaza");
        assert_eq!({ let b = plain.sim.body(h2); (b.px, b.py) }, b2);
        // (a map with doors is one the room plays: doors a look, rotations.rs LOOKS and layers.rs MAP_KEYS)
        let mut m: Value = serde_json::from_str(include_str!("../maps/bi-hangout-rink.json")).unwrap();
        m["mode"] = json!("hang");
        assert_eq!(super::super::custom::map_problem(&m), None);
        m["doors"] = json!([{ "id": "plaza", "at": [10, 10], "out": "e", "to": { "map": "world-plaza", "door": "garden" } }]);
        assert_eq!(super::super::custom::map_problem(&m), None);
        assert!(door_id_ok("garden-2") && !door_id_ok("") && !door_id_ok("a_b") && !door_id_ok(&"a".repeat(25)));
    }

    /// world-door: a world map's Hangout room has no map vote (nobody votes the Plaza onto another map); a Hangout map
    /// without doors keeps its vote
    #[test]
    fn world_rooms_have_no_map_vote() {
        let mut w = room(true);
        w.is_private = true;
        w.make_hangout();
        assert!(w.hangout && w.hang_maps.is_none(), "world room: vote on");
        let mut plain = room(false);
        plain.is_private = true;
        plain.make_hangout();
        assert!(plain.hangout && plain.hang_maps.is_some(), "Hangout room: no vote");
        assert!(has_doors(&w.map_def) && !has_doors(&plain.map_def));
    }
}
