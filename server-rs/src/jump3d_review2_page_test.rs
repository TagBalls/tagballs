use super::j3_page_test::room_vs_pred;
use crate::sim::{KEY_LEFT, KEY_RIGHT};

const KEY_JUMP: u32 = 128;

fn check(name: &str, start: (f64, f64), rule: u32, flip: Option<usize>, keys: fn(usize) -> u32) {
    let (_, d, bad) = room_vs_pred(name, start, rule, flip, keys, 120, 22);
    assert_eq!((d, bad), (None, None), "{name}: page off the server");
}
#[test]
fn q4a_page_wall_hit_in_the_air_with_air_jump() {
    check("q4a wall hit in the air, air jump on the wall", (4.5, 9.5), 1, None, |t| KEY_LEFT | if t < 2 || (9..11).contains(&t) { KEY_JUMP } else { 0 });
}
#[test]
fn q4b_page_rule_off_mid_flight() {
    check("q4b rule off at t8 mid-flight", (8.5, 9.5), 1, Some(8), |t| KEY_RIGHT | if t < 2 || (14..16).contains(&t) || (60..62).contains(&t) { KEY_JUMP } else { 0 });
}
#[test]
fn q4c_page_rule_on_mid_hop() {
    check("q4c rule on at t6 mid-hop", (8.5, 9.5), 0, Some(6), |t| KEY_RIGHT | if t < 2 || (14..16).contains(&t) || (60..62).contains(&t) { KEY_JUMP } else { 0 });
}
