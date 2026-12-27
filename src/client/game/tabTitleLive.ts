/* The tab's live title from the game (lib/tabTitle.ts liveTitle), at the HUD clock's once-a-second update
   (pages/Play.tsx tickClock): the same tick the HUD clock shows, so the two never differ; nothing per frame, and the
   title is written only when the text changed. The mode by the name players see: Capture (the match intro's word),
   Neutral flag, Eggball, Rally, Frisbee (shared/mapModes.ts MODE_LABEL). */
import { t as tGame } from '../../i18n/t/game';
import { MODE_LABEL, type MapMode } from '../../shared/mapModes';
import { liveTitle, setLiveTitle, watchingGame } from '../lib/tabTitle';
import { fmtDuration } from '../ui/bits';
import type { GameClient } from './client';

const modeName = (m: MapMode) => (m === 'ctf' ? tGame('game.matchIntro.modeCapture') : MODE_LABEL[m] ?? '');

export function liveTitleTick(c: GameClient, tick: number) {
  const st = c.state, room = c.room;
  const line = room
    ? liveTitle({ phase: st.phase, score: st.score, phaseEnds: st.phaseEnds, clutch: st.clutch, eggAdd: st.egg?.add?.ends, teams: st.teams, endless: st.endless, mode: room.mode, sandbox: room.sandbox, ended: !!c.end, team: c.me?.team, watch: watchingGame(c.me, location.pathname, location.search), tick, modeName: modeName(room.mode) }, fmtDuration)
    : '';
  setLiveTitle(line, c);
}
