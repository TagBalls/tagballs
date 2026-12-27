use super::*;

/// the six Hangout places (shared/hangoutPlaces.ts HANGOUT_PLACES): id, name. Fixed: nothing a page sends is shown
pub const PLACES: [(&str, &str); 6] = [("plaza", "Plaza"), ("playground", "Playground"), ("rink", "Skate rink"), ("treetop", "Treetop"), ("grapple-cave", "Grapple cave"), ("thruster-sky", "Thruster sky")];

/// where a leaver said they are going
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LeaveTo {
    /// a Hangout place (its name from PLACES)
    Place(&'static str),
    /// a game
    Game,
}

/// a `leave` message's `to`, read: a place id in the table, or `game: true`; anything else none
pub fn leave_to_of(to: &Value) -> Option<LeaveTo> {
    if let Some(id) = to["place"].as_str() {
        return PLACES.iter().find(|p| p.0 == id).map(|p| LeaveTo::Place(p.1));
    }
    (to["game"] == true).then_some(LeaveTo::Game)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the line for `gone` leaving, each viewer theirs: the destination line where it may be said, else "<name> left."
    pub(crate) fn say_left(&mut self, gone: &Player) {
        let plain = format!("{} left.", gone.name);
        let to = gone.ext.leave_to.filter(|_| !gone.ext.kid);
        let Some(to) = to else { return self.system(&plain, Some("join")) };
        let line = match to {
            LeaveTo::Place(name) => format!("{} went to {name}.", gone.name),
            LeaveTo::Game => format!("{} left to play.", gone.name),
        };
        // (a viewer either of whose accounts blocked the other: the plain line)
        let me = gone.ext.user_id;
        let apart = |p: &Player| match (me, p.ext.user_id) {
            (Some(a), Some(b)) => gone.ext.blocks.contains(&b) || p.ext.blocks.contains(&a),
            _ => false,
        };
        let viewers: Vec<(u8, bool)> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare).map(|p| (p.id, apart(p))).collect();
        if !viewers.iter().any(|v| v.1) {
            return self.system(&line, Some("join"));
        }
        for (id, blocked) in viewers {
            let text = if blocked { &plain } else { &line };
            self.say_to(id, serde_json::json!({ "t": "chat", "id": 0, "name": "", "team": 0, "text": text, "toTeam": false, "system": true, "note": "join" }));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// a Hangout-like private room on flat-ctf with Ann, Bo and Cy, accounts 1, 2, 3
    fn room3() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Bo", "team": 2 }, { "name": "Cy", "team": 1 }]);
        base["isPrivate"] = json!(true);
        let mut room = Room::from_map(&map, &base, &[1, 2, 1]).expect("map engine");
        room.is_private = true;
        for (k, p) in room.players.iter_mut().enumerate() {
            p.ext.user_id = Some(1 + k as i64);
        }
        room
    }
    fn id(room: &Room, n: &str) -> u8 {
        room.players.iter().find(|p| p.name == n).unwrap().id
    }
    /// the chat lines about Ann each viewer got since `from`: (to, text); None: everyone (other lines a leave may bring,
    /// a new host, left out)
    fn lines(room: &Room, from: usize) -> Vec<(Option<u8>, String)> {
        room.out[from..].iter().filter_map(|(to, s)| serde_json::from_str::<Value>(s).ok().filter(|v| v["t"] == "chat").map(|v| (*to, v["text"].as_str().unwrap_or("").to_string()))).filter(|l| l.1.starts_with("Ann ")).collect()
    }
    fn leave(room: &mut Room, n: &str, msg: Value) -> usize {
        let a = id(room, n);
        room.on_message(a, &msg);
        let from = room.out.len();
        let i = room.idx(a).unwrap();
        room.remove_player(i);
        from
    }

    #[test]
    fn table_only() {
        assert_eq!(leave_to_of(&json!({ "place": "treetop" })), Some(LeaveTo::Place("Treetop")));
        assert_eq!(leave_to_of(&json!({ "place": "grapple-cave" })), Some(LeaveTo::Place("Grapple cave")));
        assert_eq!(leave_to_of(&json!({ "game": true })), Some(LeaveTo::Game));
        for bad in [json!({ "place": "Treetop" }), json!({ "place": "<b>x</b>" }), json!({ "place": 5 }), json!({ "game": 1 }), json!(null), json!("treetop"), json!({})] {
            assert_eq!(leave_to_of(&bad), None, "{bad}");
        }
    }

    /// a leave naming a place: everyone gets "Ann went to Treetop."; a game: "Ann left to play."; none (control, as an
    /// older page sends): "Ann left."
    #[test]
    fn the_line() {
        for (to, want) in [(Some(json!({ "place": "treetop" })), "Ann went to Treetop."), (Some(json!({ "game": true })), "Ann left to play."), (None, "Ann left."), (Some(json!({ "place": "nowhere" })), "Ann left.")] {
            let mut room = room3();
            let mut msg = json!({ "t": "leave" });
            if let Some(t) = to {
                msg["to"] = t;
            }
            let from = leave(&mut room, "Ann", msg);
            assert_eq!(lines(&room, from), vec![(None, want.to_string())], "{want}");
        }
    }

    /// an under-13 leaver: the plain line whatever the page sent
    #[test]
    fn under_13_plain() {
        let mut room = room3();
        let a = id(&room, "Ann");
        let i = room.idx(a).unwrap();
        room.players[i].ext.kid = true;
        let from = leave(&mut room, "Ann", json!({ "t": "leave", "to": { "place": "plaza" } }));
        assert_eq!(lines(&room, from), vec![(None, "Ann left.".to_string())]);
    }

    /// Bo blocked Ann (or Ann blocked Bo): Bo gets "Ann left.", Cy the place; nobody gets both
    #[test]
    fn blocked_viewer_plain() {
        for ann_blocked_bo in [false, true] {
            let mut room = room3();
            let (ia, ib) = (room.idx(id(&room, "Ann")).unwrap(), room.idx(id(&room, "Bo")).unwrap());
            if ann_blocked_bo {
                room.players[ia].ext.blocks = vec![2];
            } else {
                room.players[ib].ext.blocks = vec![1];
            }
            let (bo, cy) = (id(&room, "Bo"), id(&room, "Cy"));
            let from = leave(&mut room, "Ann", json!({ "t": "leave", "to": { "place": "rink" } }));
            let got = lines(&room, from);
            assert!(got.contains(&(Some(bo), "Ann left.".to_string())), "{got:?}");
            assert!(got.contains(&(Some(cy), "Ann went to Skate rink.".to_string())), "{got:?}");
            assert_eq!(got.len(), 2, "{got:?}");
        }
    }

    /// a deliberate leave frees the seat when the connection closes without its bye; a plain drop is held, and so is a
    /// leave without its bye in a room that does not serve leave-to (a recording's: as before) (controls)
    #[test]
    fn leave_frees_the_seat_without_bye() {
        let mut off = room3();
        let a = id(&off, "Ann");
        let i = off.idx(a).unwrap();
        off.players[i].ext.key = Some("g:ann".into());
        off.on_message(a, &json!({ "t": "leave" }));
        let i = off.idx(a).unwrap();
        assert!(off.dropped(i), "control: off, a leave without its bye is held as before");
        let mut room = room3();
        room.seats.leave_frees = true;
        let a = id(&room, "Ann");
        let i = room.idx(a).unwrap();
        room.players[i].ext.key = Some("g:ann".into());
        room.on_message(a, &json!({ "t": "leave", "to": { "place": "plaza" } }));
        let i = room.idx(a).unwrap();
        assert!(!room.dropped(i), "not held");
        assert!(room.idx(a).is_none(), "gone at once");
        let mut room = room3();
        room.seats.leave_frees = true;
        let b = id(&room, "Bo");
        let i = room.idx(b).unwrap();
        room.players[i].ext.key = Some("g:bo".into());
        assert!(room.dropped(i), "control: a drop with no leave is held");
    }
}
