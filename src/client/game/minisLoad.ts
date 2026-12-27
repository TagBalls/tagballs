/* The mini-games' browser code (minis/all.ts: about 110 KB, 20 KB compressed) comes only when a mini-game plays
   (MINIS_LATE_LIVE, shared/loadingLive.ts): the room's map names its mode, the game client asks for it then
   (client.ts setMap, which makes the mode's part once it's in and hands it the mode's messages that came meanwhile),
   and a mini-game's first frame waits for it (pages/Play.tsx). Off: it loads as the game page's code runs. */
import { MINIS_LATE_LIVE } from '../../shared/loadingLive';
import { readyPart } from '../ui/lazyPart';

type Minis = typeof import('./minis/all');
let mod: Minis | null = null;
let loading: Promise<Minis> | null = null;

export function loadMinis(): Promise<Minis> {
  return (loading ??= import('./minis/all').then(
    (m) => (mod = m),
    (e) => {
      loading = null;
      throw e;
    },
  ));
}
/* the code if it's here (null until then) */
export const minisNow = () => mod;

export const MiniHud = readyPart(() => loadMinis().then((m) => m.MiniHud));
export const MiniEnd = readyPart(() => loadMinis().then((m) => m.MiniEnd));
export const PartyEnd = readyPart(() => loadMinis().then((m) => m.PartyEnd));
export const MiniCard = readyPart(() => loadMinis().then((m) => m.MiniCard));
export const StrikeChip = readyPart(() => loadMinis().then((m) => m.StrikeChip));
const PARTS = [MiniHud, MiniEnd, PartyEnd, MiniCard, StrikeChip];
/* all of it in, its parts ready to draw at once */
export const minisReady = () => !!mod && PARTS.every((p) => p.ready());
export const loadMinisAll = () => Promise.all(PARTS.map((p) => p.preload()));

if (!MINIS_LATE_LIVE) void loadMinisAll().catch(() => {});
