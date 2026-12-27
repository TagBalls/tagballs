/* The custom-game settings: time, caps, gravity style, flag reset, the mode's own settings, mercy, team size, team
 switch and bots, as a private game's lobby shows them (pages/Play.tsx Lobby) and as a map's own settings in the editor
 (MapDef.game, shared/mapGame.ts). One component, so both always offer the same choices. It renders labels for a
 .form-grid; the advanced rules are AdvancedRules (ui/rules.tsx), beside it in both places. */
import type { ReactNode } from 'react';
import type { RoomSettings } from '../../shared/protocol';
import type { MapDef } from '../../shared/map';
import { cleanRules } from '../../shared/rules';
import { MAX_PLAYERS_PER_TEAM } from '../../shared/constants';
import { ModeRuleSelects } from './rules';
import { ROOM_HEAL_LIVE } from '../../shared/roomHealLive';

export type GameValues = Pick<RoomSettings, 'timeLimitMin' | 'capLimit' | 'mercy' | 'teamSize' | 'bots' | 'botLevel' | 'botEase' | 'flagReset' | 'gravityStyle' | 'switching' | 'rules'>;

const TIMES = [1, 2, 3, 5, 6, 8, 10, 12, 15, 20, 30];
const CAPS = [1, 2, 3, 4, 5, 7, 10];
const MERCY = [2, 3, 4, 5];
const SIZES = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16];
/* a value set some other way (the host panel's full range) still shows */
const withValue = (list: number[], v: number) => (list.includes(v) || v === 0 ? list : [...list, v].sort((a, b) => a - b));

/* queue: the map's line ('gravity' for gravity maps, else its mode); def: its mode and mini-game, for the mode's own
   settings; children go after Bots (the lobby's Minimum ping) */
/* part: only the rules (time, caps, the mode's own, mercy) or only the teams (size, switching, bots), for the one lobby's
   sections (ui/lobby/setupForm.tsx); tag: a mark after a label (the group's Now / Next game, ui/groupSettings.tsx);
   maxTeam: the most a side the place takes (a custom game's room: 16 with two teams, shared/bigRoomsLive.ts; a map's
   own settings and a group's: 12) */
/* only: just these fields, in the usual order (the one lobby's essentials, and its Settings dialog's Rules: botEase
   there, Bots' level in the essentials) */
export type GameField = 'time' | 'caps' | 'gravity' | 'flagReset' | 'mode' | 'mercy' | 'teamSize' | 'switching' | 'botLevel' | 'botEase' | 'bots';
export function GameSettingsFields({ s, queue, def, isHost, set, children, part, tag, maxTeam = MAX_PLAYERS_PER_TEAM, only }: { s: GameValues; queue: string; def: Pick<MapDef, 'mode' | 'mini'> | null | undefined; isHost: boolean; set: (patch: Partial<GameValues>) => void; children?: ReactNode; part?: 'rules' | 'teams'; tag?: (k: string) => ReactNode; maxTeam?: number; only?: readonly GameField[] }) {
  const rules = part !== 'teams', teams = part !== 'rules';
  const on = (f: GameField) => !only || only.includes(f);
  /* (the label and its mark on one line: .gs-lab, ui/groupSettings.css) */
  const L = (text: string, k: string) => (tag ? <span className="gs-lab">{text}{tag(k)}</span> : text);
  return (
    <>
      {rules && <>
      {on('time') && <label data-tip="Time: how long a game lasts">
        {L('Time', 'timeLimitMin')}
        <select disabled={!isHost} value={s.timeLimitMin} data-game="timeLimitMin" onChange={(e) => set({ timeLimitMin: Number(e.target.value) })}>
          {withValue(TIMES, s.timeLimitMin).map((n) => <option key={n} value={n}>{n} min</option>)}
        </select>
      </label>}
      {on('caps') && <label data-tip="Win at: the first team to this many captures wins. No limit plays to the clock.">
        {L('Win at', 'capLimit')}
        <select disabled={!isHost} value={s.capLimit} data-game="capLimit" onChange={(e) => set({ capLimit: Number(e.target.value) })}>
          <option value={0}>No limit</option>
          {withValue(CAPS, s.capLimit).map((n) => <option key={n} value={n}>{n} caps</option>)}
        </select>
      </label>}
      {queue === 'gravity' && on('gravity') && (
        <label data-tip="Gravity: New has one jump. Classic adds a jump in the air near the top of a jump.">
          {L('Gravity', 'gravityStyle')}
          <select disabled={!isHost} value={s.gravityStyle ?? 'classic'} data-game="gravityStyle" onChange={(e) => set({ gravityStyle: e.target.value as 'new' | 'classic' })}>
            <option value="new">New</option>
            <option value="classic">Classic, with double jump</option>
          </select>
        </label>
      )}
      {queue === 'nf' && on('flagReset') && (
        <label data-tip="Flag reset: how long after a capture before the flag can be taken again">
          {L('Flag reset', 'flagReset')}
          <select disabled={!isHost} value={s.flagReset ?? 5} data-game="flagReset" onChange={(e) => set({ flagReset: Number(e.target.value) })}>
            <option value={0}>Right away</option>
            {withValue([3, 5, 8, 10, 15], s.flagReset ?? 5).map((n) => <option key={n} value={n}>{n} s after a cap</option>)}
          </select>
        </label>
      )}
      {/* the new modes' own settings (shared/modes.ts) */}
      {on('mode') && <ModeRuleSelects mode={def?.mode} mini={def?.mini} rules={s.rules} isHost={isHost} onChange={(rules) => set({ rules: cleanRules(rules) })} />}
      {on('mercy') && <label data-tip="Mercy: the game ends early once a team leads by this many captures">
        {L('Mercy', 'mercy')}
        <select disabled={!isHost} value={s.mercy} data-game="mercy" onChange={(e) => set({ mercy: Number(e.target.value) })}>
          <option value={0}>Off</option>
          {withValue(MERCY, s.mercy).map((n) => <option key={n} value={n}>{n} cap lead</option>)}
        </select>
      </label>}
      </>}
      {teams && <>
      {on('teamSize') && <label data-tip="Team size: the most players on each team, e.g. 4 v 4">
        {L('Team size', 'teamSize')}
        <select disabled={!isHost} value={s.teamSize} data-game="teamSize" onChange={(e) => set({ teamSize: Number(e.target.value) })}>
          {withValue(SIZES.filter((n) => n <= maxTeam), s.teamSize).map((n) => <option key={n} value={n}>{n} v {n}</option>)}
        </select>
      </label>}
      {on('switching') && <label data-tip="Team switch: Only to help lets a player move to the smaller team, or the one behind. Any time: whenever there is a seat. Off: never.">
        {L('Team switch', 'switching')}
        <select disabled={!isHost} value={s.switching ?? 'fair'} data-game="switching" onChange={(e) => set({ switching: e.target.value as 'fair' | 'any' | 'off' })}>
          <option value="fair">Only to help</option>
          <option value="any">Any time</option>
          <option value="off">Off</option>
        </select>
      </label>}
      {on('botLevel') && <label data-tip="Bots: how well the bots play, from Rookie to Expert">
        {L('Bots', 'botLevel')}
        <select disabled={!isHost} value={s.botLevel} data-game="botLevel" onChange={(e) => set({ botLevel: e.target.value as GameValues['botLevel'] })}>
          <option value="rookie">Rookie</option>
          <option value="regular">Regular</option>
          <option value="elite">Elite</option>
          <option value="expert">Expert</option>
        </select>
      </label>}
      {on('botEase') && ROOM_HEAL_LIVE && <label className="check" data-tip="If the server falls behind during a game, the bots play one level lower for the rest of it">
        <input type="checkbox" disabled={!isHost} checked={!!s.botEase} data-game="botEase" onChange={(e) => set({ botEase: e.target.checked })} />
        Ease bots if the server lags
      </label>}
      {children}
      {on('bots') && <label className="check" data-tip="Fill empty seats with bots: bots play in any seat no player has taken">
        <input type="checkbox" disabled={!isHost} checked={s.bots} data-game="bots" onChange={(e) => set({ bots: e.target.checked })} />
        Fill empty seats with bots{tag?.('bots')}
      </label>}
      </>}
    </>
  );
}
