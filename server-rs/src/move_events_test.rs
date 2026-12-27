//! adapt-03: a move onto WebTransport by a move key (net.rs join_ws `mv`: Room::take_over_moved, the seat kept,
//! session.rs moved_floor) landing on each game event, on whole room steps. One player's page sends an input a tick
//! through its seat (session.rs queue_input, play_inputs); the room counts the game down (its first 599 ticks), pops them (tick POP_AT), respawns them (its own
//! timer), scores their cap (CAP_AT), ends the game (END_AT), takes their map vote and counts the next game down.
//! For each of the six moments, and the tick before and after it, the game is played twice with the same arrival
//! times: once with no move (the control), once with the move landing on that tick: the inputs in flight on the
//! WebSocket come again on the session with copies of the ones the WebSocket already delivered, in order, and (the
//! datagrams' worst case) the copies last and backwards. Every tick must be the same in both: every ball's position
//! bits and keys, the score, the flags, the phase, the votes, the events the room made (none missing, none twice),
//! and which input the seat ran. A planted fault shows the comparison sees one: the inputs in flight never sent
//! again (a lost input) must differ. The floor left at 0 is run too and its count said, not held.
//! Guards: the room's part of "no lost, duplicated or reordered input, the player's state identical to a control".
//! Runs with `cargo test --lib move_events` (about a second); selected with server-rs changes (the nightly batch).
use super::*;
#[allow(unused_imports)] use crate::ticknum::{t::*, Num, Tick};
use crate::session::{play_inputs, queue_input, Seat};
use serde_json::Value;

const POP_AT: u32 = 700;
const CAP_AT: u32 = 1500;
const END_AT: u32 = 2400;
const TICKS: u32 = 2700;
const KEYS: [u32; 13] = [0, 1, 2, 4, 8, 5, 10, 6, 9, 17, 18, 20, 24];

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mv {
    /// no move: the control (the same arrival times)
    None,
    /// the move; the copies first, in order
    Moved,
    /// the move; the new inputs first, then the copies backwards
    Reordered,
    /// planted: the move without the floor, copies last and backwards
    NoFloor,
    /// planted: the inputs in flight on the WebSocket are never sent again
    Lost,
    /// the move back, a session to a WebSocket (session.rs moved_span in place of the floor): the
    /// copies first, in order; and the new inputs first, then the copies backwards
    Back,
    BackReordered,
    /// planted: the move back with no span, copies last and backwards
    BackNoSpan,
}
#[derive(Default)]
struct Run {
    /// a line a tick: everything compared
    ticks: Vec<String>,
    phases: Vec<u8>,
    events: Vec<(u32, String)>,
    vote_at: Option<u32>,
    me: u8,
}
/// the keys of the input the page made at loop tick `s` (its number is s + 1): a new choice every 9 ticks
fn keys_at(s: u32) -> u32 {
    let mut x = (s / 9).wrapping_mul(0x9e3779b9) ^ 0x85ebca6b;
    x ^= x >> 15;
    x = x.wrapping_mul(0x2c1b3c6d);
    x ^= x >> 12;
    KEYS[(x % KEYS.len() as u32) as usize]
}
/// when the input made at loop tick `s` first reaches the room: two ticks later for the first 300 (the countdown's
/// move), then the same tick (a page that sends early); the two made just before the move's tick `mv` are held by the stalled
/// WebSocket and land together the tick after it (in the control too: the same arrival times, no move)
fn lands(s: u32, mv: u32) -> u32 {
    if mv != u32::MAX && s + 2 >= mv && s < mv {
        mv + 1
    } else if s < 300 {
        s + 2
    } else {
        s.max(301)
    }
}
fn run(mv: u32, how: Mv) -> Run {
    let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/boost-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = serde_json::json!([{ "name": "R1", "team": 1 }, { "name": "B1", "team": 2 }]);
    let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
    // (three maps to vote on, as nextgame.rs rematch_tests)
    room.next.load(&serde_json::json!({ "rotation": ["a", "b", "c"], "catalog": { "a": {}, "b": {}, "c": {} } }));
    room.next.mix_line = false;
    let i = room.players.iter().position(|p| p.team == 1 && p.bot.is_none()).expect("a person on red");
    let (id, joined) = (room.players[i].id, room.players[i].joined);
    let mut seats = vec![Seat::new(id, joined, Some(1))];
    let mut out = Run { me: id, ..Default::default() };
    for t in 0..TICKS {
        let i = room.players.iter().position(|p| p.id == id).unwrap();
        if t == mv && !matches!(how, Mv::None) {
            // (net.rs join_ws, a move by a move key: the room's part, then the seat's)
            room.take_over_moved(i);
            let s = &mut seats[0];
            if matches!(how, Mv::Back | Mv::BackReordered) {
                s.moved_span = qn(s.last_heard.wire());
            } else if !matches!(how, Mv::NoFloor | Mv::BackNoSpan) {
                s.moved_floor = qn(s.last_heard.wire());
            }
            s.conn = Some(2);
        }
        // what lands this tick, in the order it lands
        let mut fresh: Vec<u32> = (t.saturating_sub(4)..=t).filter(|&s| lands(s, mv) == t).collect();
        let mut copies: Vec<u32> = vec![];
        if mv != u32::MAX && t == mv + 1 && !matches!(how, Mv::None) {
            // (the page sends again everything the room had not acknowledged at its last snapshot: the ones the
            // WebSocket did deliver, ten of them here, are copies)
            copies = (mv.saturating_sub(12)..mv.saturating_sub(2)).collect();
            if how == Mv::Lost {
                fresh.clear();
                copies.clear();
            }
        }
        let order: Vec<u32> = match how {
            Mv::Reordered | Mv::NoFloor | Mv::BackReordered | Mv::BackNoSpan => fresh.iter().copied().chain(copies.iter().rev().copied()).collect(),
            _ => copies.iter().copied().chain(fresh.iter().copied()).collect(),
        };
        for s in order {
            queue_input(&mut seats[0], qn(s + 1), keys_at(s), room.tick);
        }
        play_inputs(&mut room, &mut seats);
        room.step();
        // (the moments, made by the room's own functions right after the step: a step starts by clearing its events)
        if t == POP_AT {
            room.pop(i, None, "spike", None);
        }
        if t == CAP_AT {
            room.capture(i);
        }
        if t == END_AT {
            room.end_game();
        }
        if t == END_AT + 30 && room.next.options.is_empty() {
            room.draw_vote_options("a", &[], true);
        }
        if t > END_AT + 30 && out.vote_at.is_none() && room.phase == PHASE_ENDED {
            if let Some(o) = room.next.options.first().cloned() {
                if room.vote(id, &o, true) {
                    out.vote_at = Some(t);
                }
            }
        }
        let ev: Vec<String> = room.events.drain(..).map(|e| format!("{e:?}")).collect();
        for e in &ev {
            out.events.push((t, e.clone()));
        }
        let mut line = format!("{} ph{} {:?} {:?} {:?} ran{} k{} |", room.tick, room.phase, room.score, room.carrier, room.vote_view(), seats[0].ran_seq.wire(), seats[0].keys);
        for p in &room.players {
            if p.h < 0 {
                line.push_str(&format!(" {}:-", p.id));
            } else {
                let b = room.sim.body(p.h);
                line.push_str(&format!(" {}:{:x},{:x},{},{}", p.id, b.px.to_bits(), b.py.to_bits(), p.alive, p.keys));
            }
        }
        line.push_str(&format!(" | {}", ev.join(";")));
        out.ticks.push(line);
        out.phases.push(room.phase);
    }
    out
}
fn first_diff(a: &Run, b: &Run) -> Option<usize> {
    (0..a.ticks.len().max(b.ticks.len())).find(|&k| a.ticks.get(k) != b.ticks.get(k))
}

#[test]
fn move_events() {
    // the game with no move at all: where each moment is
    let plain = run(u32::MAX, Mv::None);
    let me = plain.me;
    let at = |what: &str, from: u32| plain.events.iter().find(|(t, e)| *t >= from && e.starts_with(what) && e.contains(&format!("id: {me}"))).map(|x| x.0);
    let seen = |a: u32, b: u32| plain.events.iter().filter(|e| e.0 >= a && e.0 <= b && !e.1.starts_with("Feat")).cloned().collect::<Vec<_>>();
    let phases = { let mut p: Vec<(usize, u8)> = plain.phases.iter().copied().enumerate().collect(); p.dedup_by_key(|x| x.1); p };
    assert_eq!(at("Pop", 0), Some(POP_AT), "the pop (me {me}; phases {phases:?}): {:?}", seen(POP_AT - 2, POP_AT + 200));
    let respawn = at("Spawn {", POP_AT).expect("the respawn after the pop");
    assert!(respawn > POP_AT + 30, "a respawn wait");
    assert_eq!(at("Cap", 0), Some(CAP_AT), "the cap: {:?}", plain.events.iter().filter(|e| e.0 + 5 > CAP_AT && e.0 < CAP_AT + 5).collect::<Vec<_>>());
    assert_eq!(plain.phases[END_AT as usize], PHASE_ENDED, "the end");
    let vote = plain.vote_at.unwrap_or_else(|| panic!("a map vote that counted; events after the end: {:?}", seen(END_AT, TICKS)));
    let countdown = (40..TICKS).find(|&t| plain.phases[t as usize] == PHASE_COUNTDOWN && plain.phases[t as usize + 12] == PHASE_COUNTDOWN).unwrap_or_else(|| panic!("a countdown; phases seen: {:?}", { let mut p = plain.phases.clone(); p.dedup(); p }));
    let moments = [("the countdown", countdown + 10), ("a pop", POP_AT), ("a respawn", respawn), ("a cap", CAP_AT), ("a map vote", vote), ("the game's end", END_AT)];
    let (mut no_floor_seen, mut lost_seen, mut no_span_seen) = (0, 0, 0);
    for (name, t0) in moments {
        for mv in [t0 - 1, t0, t0 + 1] {
            let control = run(mv, Mv::None);
            assert!(control.ticks.iter().any(|l| l.contains("Pop")) && control.vote_at == Some(vote), "the control plays the same game");
            for how in [Mv::Moved, Mv::Reordered, Mv::Back, Mv::BackReordered] {
                let moved = run(mv, how);
                if let Some(k) = first_diff(&control, &moved) {
                    panic!("a move ({how:?}) at tick {mv} ({name} at {t0}) differs from the control at tick {k}:\ncontrol {:?}\nmoved   {:?}", control.ticks.get(k), moved.ticks.get(k));
                }
                assert_eq!(control.events, moved.events, "the same events, once each ({name})");
            }
            no_floor_seen += first_diff(&control, &run(mv, Mv::NoFloor)).is_some() as u32;
            no_span_seen += first_diff(&control, &run(mv, Mv::BackNoSpan)).is_some() as u32;
            lost_seen += first_diff(&control, &run(mv, Mv::Lost)).is_some() as u32;
        }
    }
    // (the planted faults: the comparison is not blind)
    // (without the floor: said, not held. A seat that has played all it heard takes no harm from a copy; the floor is
    // for inputs heard and not yet played, a pause or a minimum ping hold: session.rs moved_floor_drops_copies)
    assert!(lost_seen > 0, "inputs never sent again are seen in at least one of the 18 moves");
    eprintln!("move_events: 6 moments x 3 ticks x 2 orders x 2 ways (up, back) identical to their controls; without the floor {no_floor_seen} of 18 differ, the move back without its span {no_span_seen} of 18, with lost inputs {lost_seen} of 18; moments at ticks {moments:?}");
}
