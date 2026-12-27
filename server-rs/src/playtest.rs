//! A group playtest from the editor (cowork.ts, room.ts playtestPush and editInPlace): a private room World made for an
//! editing session (`config/<code>` names it: `playtest`, the session's invite code or shared draft id), unlisted. The
//! session pushes its latest draft in through World (/__host/playtest-map with the host key, net.rs): a push starts the
//! game fresh on it (or carries the score, stats and clock on with `keep`; a lobby just shows it), and its editors with
//! accounts get the host's controls (co-hosts by player key). Live edit (`live`: the editor's Play here) changes the
//! map under the balls: the same map id, the world rebuilt, every live ball back where it was at its speed, a ball a
//! changed cell now covers moved to the nearest open spot (rings out a quarter tile apart), no spawn shown and no chat
//! line. The room waits 10 minutes empty (everyone back in the editor) before it closes. A draft this room can't play
//! is refused (409), and the editor makes a new room for it, which World places where it plays (Backup when no Rust
//! process can).
use super::custom::cut16;
use super::*;
use serde_json::{json, Value};

/// room.ts editInPlace's covered test: a little smaller than the ball (PHYS.ballRadius 0.475 tiles), so one resting
/// against a wall isn't in it
const COVER_R: f64 = 0.475 * 0.8;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the session this room was made for (Room.playtest), from World's config
    pub fn make_playtest(&mut self, session: &str) {
        self.playtest = Some(session.to_string());
        self.settings["listed"] = json!(false);
    }

    /// Room.playtestPush: the session's latest draft (only this room's own session): true when it went in
    pub fn playtest_push(&mut self, session: &str, def: &Value, keep: bool, by: &str, cohosts: &Value, live: bool) -> bool {
        if !self.is_private || self.playtest.as_deref() != Some(session) || self.is_match() || self.sandbox.is_some() {
            return false;
        }
        for k in cohosts.as_array().map_or(&[][..], |a| a.as_slice()).iter().take(20).filter_map(|k| k.as_str()) {
            let ok = k.len() >= 3 && k.len() <= 14 && k.starts_with("u:") && k[2..].bytes().all(|b| b.is_ascii_digit());
            if ok && !self.custom.co_hosts.iter().any(|c| c == k) {
                self.custom.co_hosts.push(k.to_string());
            }
        }
        if live {
            return self.edit_in_place(def);
        }
        let Ok(id) = self.custom_admit(def) else { return false };
        let restart = !keep && self.phase == PHASE_ENDED;
        let say = format!("{by} pushed the latest changes{}.", if keep && self.counting_now() { ", score kept" } else { "" });
        self.live_switch(Some(id), by, keep, restart, Some(say));
        true
    }

    /// Room.editInPlace: the map changes under the balls (private games only, never a cup match or a scrim)
    pub fn edit_in_place(&mut self, def: &Value) -> bool {
        if !self.is_private || self.is_match() {
            return false;
        }
        let cur = self.map_id();
        let mut d = def.clone();
        d["id"] = json!(cur);
        // (a draft this room can't play: refused, nothing changes)
        if self.custom_admit(&d).is_err() {
            return false;
        }
        let mut old_grids: std::collections::HashMap<u8, Vec<Vec<char>>> = std::collections::HashMap::new();
        let mut kept: Vec<(u8, f64, f64, f64, f64, u8)> = vec![];
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if !p.alive || p.h < 0 {
                continue;
            }
            let b = self.sim.body(p.h);
            let (x, y, vx, vy) = (b.px, b.py, b.vx, b.vy);
            let l = self.floor_of(i);
            kept.push((p.id, x, y, vx, vy, l));
            if !old_grids.contains_key(&l) {
                let g = self.grid_on(l).to_vec();
                old_grids.insert(l, g);
            }
            // (loadMap respawns everyone on a team: here, on its floor)
            self.players[i].next_spawn = Some((x, y));
            self.players[i].pw.fl.spot = l;
        }
        let ev_at = self.events.len();
        self.change_map(&cur);
        // (the respawns just made are no spawns: no flash, no teleport)
        let mut k = 0;
        self.events.retain(|e| {
            k += 1;
            k <= ev_at || !matches!(e, Event::Spawn { id, .. } if kept.iter().any(|x| x.0 == *id))
        });
        let solid_at = |g: &[Vec<char>], tx: i64, ty: i64| super::mini::solid_char(cell(g, tx, ty));
        let covered = |g: &[Vec<char>], x: f64, y: f64, only: Option<&[Vec<char>]>| {
            for ty in (y - COVER_R).floor() as i64..=(y + COVER_R).floor() as i64 {
                for tx in (x - COVER_R).floor() as i64..=(x + COVER_R).floor() as i64 {
                    if only.map_or(false, |o| cell(o, tx, ty) == cell(g, tx, ty)) {
                        continue;
                    }
                    let c = cell(g, tx, ty);
                    let nx = (tx as f64).max(x.min(tx as f64 + 1.0));
                    let ny = (ty as f64).max(y.min(ty as f64 + 1.0));
                    if solid_at(g, tx, ty) && (nx - x).powi(2) + (ny - y).powi(2) < COVER_R * COVER_R {
                        return true;
                    }
                    if matches!(c, Some('7' | '9' | '1' | '3')) && x.floor() as i64 == tx && y.floor() as i64 == ty {
                        return true;
                    }
                }
            }
            false
        };
        for (id, x, y, vx, vy, l) in kept {
            let Some(i) = self.idx(id) else { continue };
            let h = self.players[i].h;
            if h < 0 {
                continue;
            }
            let g = self.grid_on(l).to_vec();
            let was = &old_grids[&l];
            let mut at: Option<(f64, f64)> = None;
            if covered(&g, x, y, Some(was)) {
                let mut r = 0.25;
                while r <= 10.0 && at.is_none() {
                    let n = 8f64.max(js_round((2.0 * std::f64::consts::PI * r) / 0.2)) as u32;
                    for k in 0..n {
                        let a = (k as f64 / n as f64) * 2.0 * std::f64::consts::PI;
                        let (cx, cy) = (x + crate::jsmath::cos(a) * r, y + crate::jsmath::sin(a) * r);
                        if !covered(&g, cx, cy, None) {
                            at = Some((cx, cy));
                            break;
                        }
                    }
                    r += 0.25;
                }
            }
            if let Some((ax, ay)) = at {
                self.sim.set_transform(h, ax, ay, 0.0);
            }
            let (nvx, nvy) = if at.is_some() { (0.0, 0.0) } else { (vx, vy) };
            self.sim.set_velocity(h, nvx, nvy);
        }
        true
    }

    /// World's push into this room (/__host/playtest-map: gameRoom.ts's body); None is the Durable Object's 409
    pub fn playtest_call(&mut self, b: &Value) -> Option<Value> {
        let (Some(session), true) = (b["session"].as_str(), b["def"].is_object()) else { return None };
        let by = cut16(&super::grouplive::js_string(&b["by"]), 40);
        let cohosts = if b["cohosts"].is_array() { b["cohosts"].clone() } else { json!([]) };
        self.playtest_push(session, &b["def"], msgs::truthy(&b["keep"]), &by, &cohosts, b["live"] == Value::Bool(true)).then(|| json!("ok"))
    }
}

/// g[ty][tx], or None outside (a solid edge)
fn cell(g: &[Vec<char>], tx: i64, ty: i64) -> Option<char> {
    if tx < 0 || ty < 0 {
        return None;
    }
    g.get(ty as usize).and_then(|r| r.get(tx as usize)).copied()
}
