/* Map scripts on the game page (shared/mapScript.ts, server/mapScriptRoom.ts): the script's HUD rows by the score
   (ScriptRows) and its banners over the field (ScriptSays, each for SAY_MS). Everything comes from GameState.script;
   nothing here decides anything. */
import { useEffect, useRef, useState } from 'react';
import type { GameClient } from './client';
import { TEAM_SPEC } from '../../shared/constants';
import './scriptHud.css';

const SAY_MS = 3000;

export function ScriptRows({ client }: { client: GameClient }) {
  const rows = client.state.script?.rows;
  if (!rows?.length) return null;
  return (
    <div className="script-rows" data-testid="script-rows">
      {rows.map(([k, v]) => (
        <span key={k} className="script-row"><span className="k">{k}</span><b>{v}</b></span>
      ))}
    </div>
  );
}

export function ScriptSays({ client }: { client: GameClient }) {
  const sv = client.state.script;
  const [shown, setShown] = useState<{ n: number; text: string; until: number }[]>([]);
  const seen = useRef(0);
  const msgs = sv?.msgs;
  useEffect(() => {
    const fresh = (msgs ?? []).filter((m) => m.n > seen.current);
    if (!fresh.length) return;
    seen.current = Math.max(...fresh.map((m) => m.n));
    const team = client.me?.team ?? TEAM_SPEC;
    const mine = fresh.filter((m) => !m.team || team === TEAM_SPEC || m.team === team);
    if (!mine.length) return;
    const until = performance.now() + SAY_MS;
    setShown((s) => [...s, ...mine.map((m) => ({ n: m.n, text: m.text, until }))].slice(-3));
  }, [msgs, client]);
  /* each banner goes when its time is up (its own timer: state messages come and go meanwhile) */
  useEffect(() => {
    if (!shown.length) return;
    const next = Math.min(...shown.map((m) => m.until));
    const id = setTimeout(() => setShown((s) => s.filter((m) => m.until > performance.now() + 20)), Math.max(0, next - performance.now()) + 30);
    return () => clearTimeout(id);
  }, [shown]);
  /* a new game or a map without a script: counting starts over */
  useEffect(() => {
    if (!sv) seen.current = 0;
  }, [sv]);
  if (!shown.length) return null;
  return (
    <div className="script-says" role="status" data-testid="script-say">
      {shown.map((m) => <div key={m.n} className="script-say">{m.text}</div>)}
    </div>
  );
}
