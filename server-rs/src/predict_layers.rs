//! The page's predictor on maps with floors and tracks (W9v; room-wasm `pred_layer*`): a multi-layer map's balls each
//! on a floor (layers.rs BallFloor.floor: stairs take them up and down in the step, stairsAfter; every wall, piece and
//! ball they meet is their floor's), and a gravity map's loops' lanes (gravity.rs GBall.track). The page keeps both in
//! one number (layers.ts BallPower.layer: the floor in bits 0 to 2, the track in bits 3 and 4), set from each snapshot
//! (syncPower) and by its own guesses (a portal's trip, a pop); it tells the predictor where it changed (`layer`) and
//! reads it back after each step (`layer_rows`). Nothing a server plays reads this file.
use super::Pred;

/// a ball's layer row (`layer_rows`): id, layer (floor | track << 3)
pub const LAYER_ROW: usize = 2;

impl Pred {
    /// a ball's layer as the page's world has it (BallPower.layer)
    pub fn layer(&mut self, id: u8, layer: u32) {
        let Some(i) = self.idx(id) else { return };
        let p = &mut self.room.players[i];
        p.pw.fl.floor = (layer & 7) as u8;
        p.gj.track = ((layer >> 3) & 3) as u8;
    }
    /// after a step: every ball's layer row, on a map with floors or a gravity map (none elsewhere)
    pub(super) fn layers_after(&mut self) {
        let r = &mut self.room;
        let mut rows = std::mem::take(&mut r.pred.as_mut().unwrap().layer_rows);
        rows.clear();
        if r.layers.is_some() || r.grav.is_some() {
            for p in r.players.iter().filter(|p| p.h >= 0) {
                rows.extend_from_slice(&[p.id as f64, (p.pw.fl.floor | (p.gj.track << 3)) as f64]);
            }
        }
        r.pred.as_mut().unwrap().layer_rows = rows;
    }
    /// the layer rows after the last step (LAYER_ROW numbers each)
    pub fn layer_rows(&self) -> &[f64] {
        &self.room.pred.as_ref().unwrap().layer_rows
    }
}
