/* Reach the goal's map settings (shared/goal.ts), under Map > Win by: how it's won, the time to finish and the clear
   condition. The Goal piece and coins are in the palette's Mode pieces. */
import type { MapDef } from '../../shared/map';
import { CLEAR_KINDS, CLEAR_NAMES, TIME_CHOICES, UNDER_MAX, goalBoxes, goalCoins, secsLabel, type ClearKind, type MapGoal } from '../../shared/goal';

export function GoalSettings({ def, editable, commit }: { def: MapDef; editable: boolean; commit: (next: MapDef) => void }) {
  const g = def.goal ?? {};
  const set = (patch: Partial<MapGoal>) => {
    const next: MapGoal = { ...g, ...patch };
    for (const k of Object.keys(next) as (keyof MapGoal)[]) if (next[k] === undefined) delete next[k];
    if (next.clear !== 'under') delete next.under;
    else next.under ??= 30;
    commit({ ...def, goal: next });
  };
  const goals = goalBoxes(def).length, coins = goalCoins(def).length;
  return (
    <div className="tbe-goal" data-testid="goal-settings">
      <label data-tip="Finish: Everyone on their own: each player's run is timed, and they can go again. First to finish wins: a race to the goal from the start.">
        Finish
        <select value={g.style ?? 'solo'} disabled={!editable} data-testid="goal-style" onChange={(e) => set({ style: e.target.value === 'first' ? 'first' : undefined })}>
          <option value="solo">Everyone on their own</option>
          <option value="first">First to finish wins</option>
        </select>
      </label>
      <label data-tip="Time to finish: an attempt that runs out of time pops you. Off: no limit.">
        Time to finish
        <select value={g.time ?? 0} disabled={!editable} data-testid="goal-time" onChange={(e) => set({ time: Number(e.target.value) || undefined })}>
          <option value={0}>Off</option>
          {TIME_CHOICES.map((s) => <option key={s} value={s}>{secsLabel(s)}</option>)}
        </select>
      </label>
      <label data-tip="Clear condition: one extra rule a finish must meet to count, e.g. collect every coin first, or never touch a wall">
        Clear condition
        <select value={g.clear ?? ''} disabled={!editable} data-testid="goal-clear" onChange={(e) => set({ clear: (e.target.value || undefined) as ClearKind | undefined })}>
          <option value="">None</option>
          {CLEAR_KINDS.filter((k) => k !== 'walls' || !def.gravity || g.clear === 'walls').map((k) => <option key={k} value={k}>{CLEAR_NAMES[k]}</option>)}
        </select>
      </label>
      {g.clear === 'under' && (
        <label data-tip="Finish under: a finish only counts within this many seconds">
          Finish under
          <span className="tbe-goal-num">
            <input type="number" min={1} max={UNDER_MAX} value={g.under ?? 30} disabled={!editable} data-testid="goal-under" onChange={(e) => set({ under: Math.max(1, Math.min(UNDER_MAX, Math.round(Number(e.target.value) || 1))) })} />
            <span className="muted">s</span>
          </span>
        </label>
      )}
      <p className="muted small" data-testid="goal-note">
        {!goals ? 'Place a Goal from Mode pieces. Touch it to win.' : `${goals} ${goals === 1 ? 'goal' : 'goals'}${coins ? `, ${coins} ${coins === 1 ? 'coin' : 'coins'}` : ''}. No flags needed.`}
        {g.clear === 'coins' && !coins ? ' Add coins from Mode pieces.' : ''}
      </p>
    </div>
  );
}
