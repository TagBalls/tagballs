//! Conveyor strips (MapDef.objects of kind 'conveyor', shared/objects.ts), as the TypeScript room plays them on the
//! ground of a top-down map: a rotated rectangle pushing along its arrow, its speed a CONVEYOR_SPEEDS multiple (the
//! index's k), a team strip (params.team 1 to 4) moving only that team's balls. physics.ts pushes adds each strip a
//! ball's centre is on (objConveyorAt, in the index's order for that cell) after the tile belts' push, times
//! conveyorAccel, in the same sum (belts.rs belts_before_step).
use crate::objects::ObjIndex;

/// objects.ts objTeam: a strip's team (params.team 1 to 4), 0 moving everyone
fn team_of(r: &crate::objects::RObj) -> u8 {
    match r.o.param("team").as_f64() {
        Some(t) if t == 1.0 || t == 2.0 || t == 3.0 || t == 4.0 => t as u8,
        _ => 0,
    }
}

/// any strip, on any layer (physics.ts ex.ob.conv: the map's strips; off the ground only on a multi-layer map,
/// rotations.rs and layers.rs)
pub fn any(ix: &ObjIndex) -> bool {
    !ix.conv.is_empty()
}

/// objects.ts objConveyorAt: the strips' push at (x, y) on layer l for a ball of `team` (a sum of unit vectors times
/// their speeds, from 0 as the TypeScript's out array starts), team strips skipping the others
pub fn conveyor_at(ix: &ObjIndex, x: f64, y: f64, l: i64, team: u8) -> (f64, f64) {
    let (mut ox, mut oy) = (0.0, 0.0);
    let Some(near) = ix.near(x, y, l) else { return (ox, oy) };
    for &i in near {
        let r = &ix.list[i];
        if r.kind != "conveyor" || !r.contains(x, y) {
            continue;
        }
        let t = team_of(r);
        if t != 0 && t != team {
            continue;
        }
        ox += r.ux * r.k;
        oy += r.uy * r.k;
    }
    (ox, oy)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn strips_push_along_their_arrow() {
        let map = json!({ "tiles": ["##########", "#........#", "#........#", "#........#", "##########"], "objects": [
            { "id": "a", "kind": "conveyor", "x": 4, "y": 2, "angle": 0, "w": 4, "h": 1, "params": { "speed": 2.5 } },
            { "id": "b", "kind": "conveyor", "x": 4, "y": 2, "angle": 90, "w": 2, "h": 1, "params": { "team": 2 } }
        ] });
        let ix = crate::objects::build_obj_index(&map).unwrap().unwrap();
        assert!(any(&ix));
        let (x, y) = conveyor_at(&ix, 4.2, 2.1, 0, 1);
        assert!((x - 2.5).abs() < 1e-9 && y.abs() < 1e-9, "{x} {y}");
        let (x, y) = conveyor_at(&ix, 4.2, 2.1, 0, 2);
        assert!((x - 2.5).abs() < 1e-9 && (y - 1.0).abs() < 1e-9, "{x} {y}");
        assert_eq!(conveyor_at(&ix, 1.5, 1.5, 0, 1), (0.0, 0.0));
        // (the test maps play, in public and custom games)
        for text in [include_str!("../maps/strips-ctf.json"), include_str!("../maps/strips-nf.json")] {
            let def: serde_json::Value = serde_json::from_str(text).unwrap();
            assert!(crate::room::rotations::playable(&def) && crate::room::custom::map_problem(&def).is_none());
            let mut d = def.clone();
            // (one on a layer the map doesn't have is dropped, objects.ts cleanObject: it plays since rust-gaps-2)
            d["objects"].as_array_mut().unwrap().push(json!({ "kind": "conveyor", "x": 9, "y": 9, "layer": 1 }));
            assert!(crate::room::rotations::playable(&d));
        }
    }
}
