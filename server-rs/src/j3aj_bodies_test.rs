use super::ball_stand_test::place;
use super::predict_j3_test::j3_map;
use super::{base, Room, PHASE_PLAYING};
use crate::sim::KEY_RIGHT;
use crate::snapdec::{decode, SNAP_AJ_MARK};
use crate::wire::{code_body_side, decode_body, tags_end, Mode, Scratch};
use serde_json::json;

const KEY_JUMP: u32 = 128;
const TICKS: usize = 44;
/// (ball, tick of the jump, tick of the air jump)
const JUMPS: [(usize, usize, Option<usize>); 3] = [(0, 2, Some(8)), (2, 5, None), (3, 6, Some(12))];

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// the room's bodies, one per tick, with the rule `rule`
fn bodies(rule: u32) -> Vec<Vec<u8>> {
    let map = j3_map();
    let teams = [1u8, 1, 1, 1, 0];
    let mut b = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": { "jump3d": rule } } }));
    b["players"] = json!(teams.iter().enumerate().map(|(k, t)| json!({ "name": format!("P{k}"), "team": t })).collect::<Vec<_>>());
    let mut room = Room::from_map(&map, &b, &teams).expect("map engine");
    room.is_private = true;
    room.settings["rules"] = json!({ "jump3d": rule });
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    room.step();
    assert_eq!(room.players.len(), 5, "four balls and a spectator");
    for i in 0..4 {
        assert!(room.players[i].h >= 0, "ball {i} made");
        place(&mut room, i, 2.5, 2.5 + 3.0 * i as f64, 0.0, 0.0);
    }
    assert!(!room.in_snapshot(4), "the spectator has no record");
    let mut out = vec![];
    for t in 0..TICKS {
        for i in 0..4 {
            let mut k = KEY_RIGHT;
            for &(w, j, a) in &JUMPS {
                if w == i && ((j..j + 2).contains(&t) || a.is_some_and(|a| (a..a + 2).contains(&t))) {
                    k |= KEY_JUMP;
                }
            }
            room.players[i].keys = k;
        }
        room.step();
        room.snapshot_body();
        out.push(room.body.clone());
    }
    out
}

/// the body less its 0xB1 block (an old server's body: the same bytes otherwise)
fn strip(b: &[u8]) -> Vec<u8> {
    let s = decode(b).expect("a snapshot");
    match s.tags.iter().find(|t| t.0 == SNAP_AJ_MARK) {
        Some(&(_, at, len)) => [&b[..at - 3], &b[at + len..]].concat(),
        None => b.to_vec(),
    }
}

/// the decoded snapshot as an old reader has it: no aj, the tagged blocks by their bytes, 0xB1 left out
fn old_view(b: &[u8]) -> String {
    let s = decode(b).expect("a snapshot");
    let balls: Vec<_> = s.balls.iter().map(|r| {
        let mut r = r.clone();
        r.aj = None;
        format!("{r:?}")
    }).collect();
    let tags: Vec<_> = s.tags.iter().filter(|t| t.0 != SNAP_AJ_MARK).map(|&(m, at, len)| (m, b[at..at + len].to_vec())).collect();
    let props = s.props.map(|p| b[p..].to_vec());
    let ab = s.ab.map(|(at, len)| b[at..at + len].to_vec());
    format!("{} {} {} {balls:?} {tags:?} {props:?} {ab:?} {:?}", s.tick, s.ack, s.buffer, tags_end(b).map(|e| b[e..].to_vec()))
}

const MODES: [(&str, Mode); 5] = [
    ("w2", Mode { field: false, age: false, w5: false, w6: false, w7: false }),
    ("w4", Mode { field: true, age: false, w5: false, w6: false, w7: false }),
    ("w5", Mode { field: true, age: false, w5: true, w6: false, w7: false }),
    ("w6", Mode { field: true, age: false, w5: true, w6: true, w7: false }),
    ("w7", Mode { field: true, age: false, w5: true, w6: true, w7: true }),
];

/// the coded frame read back by wire.rs decode_body, which reads key frames, xor deltas and field-coded W6/W7 deltas
/// only: a field-coded frame without W6 (wire 4 and 5) it refuses by design (wire.rs decode_body `if !w6 { return None }`;
/// the page's SnapExpander reads those: scripts/j3aj-bodies-test.ts round-trips every mode through it). So: the body,
/// or None for a wire 4/5 field frame; the same rule on the body less its 0xB1 block (the control: the block decides nothing)
fn read_back(prev: Option<&[u8]>, prev2: Option<&[u8]>, c: &[u8], s: &mut Scratch) -> Result<(), String> {
    const FIELD: u8 = 2;
    let got = decode_body(prev, prev2, c, s);
    let field45 = c[0] & 1 == 0 && c[0] & FIELD != 0 && c[0] & crate::wire::W6 == 0;
    match (field45, got) {
        (true, None) => Err("field45".into()),
        (false, Some(_)) => Ok(()),
        (f, g) => Err(format!("field45 {f}, decoded {}", g.is_some())),
    }
}

/// one stream's fixture: a JSON line per tick, {"t","body","w2","w4","w5","w6","w7"} (hex), key frames at ticks 0 and 20 (no base)
fn fixture(name: &str, bs: &[Vec<u8>], field45: &mut usize, field45_ctl: &mut usize) -> String {
    let mut s = Scratch::default();
    let mut c = vec![];
    let mut out = format!("{{\"stream\":\"{name}\",\"ticks\":{}}}\n", bs.len());
    for i in 0..bs.len() {
        let key = i % 20 == 0;
        let prev = (!key).then(|| bs[i - 1].as_slice());
        let prev2 = (!key && i >= 2 && (i - 1) % 20 != 0).then(|| bs[i - 2].as_slice());
        let mut line = format!("{{\"t\":{i},\"key\":{key},\"body\":\"{}\"", hex(&bs[i]));
        for (m, mode) in MODES {
            code_body_side(prev, prev2, &bs[i], mode, &mut c, &mut s);
            match read_back(prev, prev2, &c, &mut s) {
                Ok(()) => assert_eq!(decode_body(prev, prev2, &c, &mut s).as_deref(), Some(bs[i].as_slice()), "{name} tick {i} {m}: the coded frame decodes to the body"),
                Err(e) if e == "field45" => *field45 += 1,
                Err(e) => panic!("{name} tick {i} {m}: {e}"),
            }
            // (the control: the same body less its 0xB1 block, coded on the bases less theirs, reads back the same way)
            let (sp, sp2, sb) = (prev.map(strip), prev2.map(strip), strip(&bs[i]));
            let mut c2 = vec![];
            code_body_side(sp.as_deref(), sp2.as_deref(), &sb, mode, &mut c2, &mut s);
            match read_back(sp.as_deref(), sp2.as_deref(), &c2, &mut s) {
                Ok(()) => assert_eq!(decode_body(sp.as_deref(), sp2.as_deref(), &c2, &mut s).as_deref(), Some(sb.as_slice()), "{name} tick {i} {m} control"),
                Err(e) if e == "field45" => *field45_ctl += 1,
                Err(e) => panic!("{name} tick {i} {m} control: {e}"),
            }
            line += &format!(",\"{m}\":\"{}\"", hex(&c));
        }
        out += &line;
        out += "}\n";
    }
    out
}

#[test]
fn j3aj_bodies_real_old_readers_and_fixtures() {
    let on = bodies(1);
    let off = bodies(0);
    // (what the stream holds: no flight, the block empty, one id, two ids, three balls flying; rule off: never a block)
    let (mut none, mut empty, mut one, mut two, mut three) = (0, 0, 0, 0, 0);
    for (t, b) in on.iter().enumerate() {
        let s = decode(b).expect("a snapshot");
        let blocks: Vec<_> = s.tags.iter().filter(|x| x.0 == SNAP_AJ_MARK).collect();
        let fly = s.balls.iter().filter(|r| r.flags & 128 != 0).count();
        assert!(blocks.len() <= 1, "tick {t}: one block at most");
        match blocks.first() {
            None => none += 1,
            Some(&&(_, _, 0)) => empty += 1,
            Some(&&(_, _, 1)) => one += 1,
            Some(_) => two += 1,
        }
        if fly >= 3 {
            three += 1;
        }
        // (the old readers: the body with the block reads as the body without it)
        assert_eq!(old_view(b), old_view(&strip(b)), "tick {t}: old readers");
        if !blocks.is_empty() {
            assert!(s.balls.iter().all(|r| r.aj.is_some() == (r.flags & 128 != 0)), "tick {t}: aj on every BF_AIR ball");
            assert!(decode(&strip(b)).unwrap().balls.iter().all(|r| r.aj.is_none()), "tick {t}: no block, no aj");
            assert_eq!(tags_end(b).unwrap() - tags_end(&strip(b)).unwrap(), 3 + blocks[0].2, "tick {t}: tags_end moves by the block");
        }
    }
    eprintln!("j3aj bodies: rule on {} ticks: no block {none}, empty {empty}, one id {one}, two ids {two}, three flying {three}", on.len());
    assert!(none >= 2 && empty >= 1 && one >= 1 && two >= 1 && three >= 1, "the stream covers every case");
    for (t, b) in off.iter().enumerate() {
        assert!(decode(b).unwrap().tags.iter().all(|x| x.0 != SNAP_AJ_MARK), "rule off tick {t}: no block");
    }
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../scripts/fixtures/j3aj");
    for (name, bs) in [("on", &on), ("off", &off)] {
        let (mut f45, mut f45c) = (0, 0);
        let want = fixture(name, bs, &mut f45, &mut f45c);
        // (wire 4/5 field frames: decode_body refuses them with and without the block, the same count; the page reads them)
        eprintln!("j3aj bodies: {name}: wire 4/5 field frames {f45} (control less 0xB1: {f45c}); every other frame of w2/w4/w5/w6/w7 decodes to its body");
        assert_eq!(f45, f45c, "{name}: the block changes which frames decode_body reads");
        let path = format!("{dir}/{name}.jsonl");
        if std::env::var("TB_J3AJ_WRITE").is_ok_and(|v| v == "1") {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(&path, &want).unwrap();
            eprintln!("j3aj bodies: wrote {path} ({} bytes)", want.len());
        } else {
            let got = std::fs::read_to_string(&path).unwrap_or_default();
            assert!(got == want, "{path} differs from the room's bodies now: TB_J3AJ_WRITE=1 cargo test --release -p tb-room --features space --lib -- j3aj_bodies");
        }
    }
}

#[test]
fn j3aj_replay_told_22() {
    use super::j3_page_test::{room_vs_pred, OLD_SERVER, TOLD};
    TOLD.with(|t| t.set(true));
    let (air, d, bad) = room_vs_pred("aj told, replay 22", (2.5, 7.5), 1, None, super::predict_j3_test::keys, 90, 22);
    OLD_SERVER.with(|o| o.set(true));
    let (_, cd, cbad) = room_vs_pred("aj dropped (control), replay 22", (2.5, 7.5), 1, None, super::predict_j3_test::keys, 90, 22);
    OLD_SERVER.with(|o| o.set(false));
    TOLD.with(|t| t.set(std::env::var("TB_J3_TOLD").as_deref() == Ok("1")));
    eprintln!("j3aj replay 22: told: {air} ticks in the air, straight {d:?}, replay {bad:?}; control (dropped): straight {cd:?}, replay {cbad:?}");
    assert!(air > 22, "the flight spans the replay");
    assert_eq!((d, bad), (None, None), "told: every row equal to the server's");
}
