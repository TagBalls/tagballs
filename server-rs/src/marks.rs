//! Ground tags (src/shared/groundMarks.ts; unlocks.ts cleanCosmetics keeps `mark` and `markTint`): the mark a ball
//! leaves on the floor where it tags someone, and its tint. Everyone sees everyone's, so each player's entry in the
//! players list carries them (room.ts playerInfos): `mark`, always (the free Check when none was picked), and
//! `markTint` when it isn't the team's color. Picked from fixed lists only, as cleanCosmetics picks them: no mark
//! ('none') or the free one, else a store mark the account owns ('mark.<key>' in the ticket's `owned`); the tint one
//! of the fixed ones.
use serde_json::Value;

/// groundMarks.ts FREE_MARK
pub const FREE_MARK: &str = "check";
const LEVEL_MARKS: [&str; 2] = ["none", FREE_MARK];
const STORE_MARKS: [&str; 0] = [];
/// MARK_TINTS less 'team' (the team's color: none kept)
const TINTS: [&str; 1] = ["white"];

/// cleanCosmetics' mark: the one asked for when anyone may wear it or the account owns it, else the free one
pub fn mark_of(cosmetics: &Value, owned: &Value) -> String {
    let Some(m) = cosmetics["mark"].as_str() else { return FREE_MARK.into() };
    let owns = |id: &str| owned.as_array().map_or(false, |a| a.iter().any(|x| x.as_str() == Some(id)));
    if LEVEL_MARKS.contains(&m) || (STORE_MARKS.contains(&m) && owns(&format!("mark.{m}"))) { m.into() } else { FREE_MARK.into() }
}
/// cleanCosmetics' markTint: a fixed tint other than the team's, else none
pub fn tint_of(cosmetics: &Value) -> Option<String> {
    cosmetics["markTint"].as_str().filter(|t| TINTS.contains(t)).map(String::from)
}

