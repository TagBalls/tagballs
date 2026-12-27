/* Dungeon and Boss fight on the game page (shared/minis/dungeon.ts): your health, level and XP, gold, the room and the
   lives left, the boss's bar across the top, your Strike in the powerup bar (Space: the Dash powerup underneath, shown
   as what it does here), and the run's end screen. */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { TICK_RATE } from '../../../shared/constants';
import type { DungeonData } from '../../../shared/simData/minis/dungeon';
import type { GameClient } from '../client';
import { dungeonData, strikeState } from './dungeon';
import './dungeon.css';

const clock = (ticks: number) => {
  const s = Math.max(0, Math.floor(ticks / TICK_RATE));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function DungeonHud({ client }: { client: GameClient }) {
  const d = dungeonData(client);
  if (!d || client.end) return null;
  const me = d.heroes[client.you];
  /* (on the body: the HUD's own box would hold a fixed box inside it) */
  return createPortal(
    <>
      {d.boss && <BossBar boss={d.boss} />}
      <div className="dg-hud" data-testid="dg-hud">
        <div className="dg-row">
          <span className="dg-room">{d.rooms > 1 ? `Room ${d.room + 1} of ${d.rooms}` : 'Boss fight'}</span>
          <span className="dg-lives" aria-label={`${d.lives} lives`}>{'♥'.repeat(Math.max(0, d.lives))}<span className="dg-lost">{'♥'.repeat(Math.max(0, 3 - d.lives))}</span></span>
        </div>
        {me && (
          <>
            <div className="dg-hp" title="Health">
              <div className="dg-hp-fill" style={{ width: `${(100 * me.hp) / me.mx}%`, background: me.hp / me.mx > 0.5 ? '#5ee07a' : me.hp / me.mx > 0.25 ? '#ffc43d' : '#ff5d5d' }} />
              {me.sh > 0 && <div className="dg-hp-sh" style={{ width: `${Math.min(100, (100 * me.sh) / me.mx)}%` }} />}
              <span>{me.hp} / {me.mx}</span>
            </div>
            <div className="dg-row dg-small">
              <span className="dg-lv">Level {me.lv}</span>
              <div className="dg-xp" title="XP"><div style={{ width: `${(100 * me.xp) / me.nx}%` }} /></div>
              <span className="dg-gold">{me.g} gold</span>
            </div>
            <div className="dg-row dg-tiny">
              <span>Hit {me.dmg}</span>
              {me.spd > 0 && <span>Speed +{Math.round(me.spd * 10)}%</span>}
              {me.sh > 0 && <span>Shield {me.sh}</span>}
              <span className="dg-keys">Space strike · F shoot</span>
            </div>
          </>
        )}
      </div>
    </>,
    document.body,
  );
}

/* Space in a run: Strike, with a sword and its rest draining across the chip, read from prediction every frame (the
   page's own chip for the Dash powerup it rides on is hidden) */
export function StrikeChip({ client }: { client: GameClient }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      const el = ref.current, s = strikeState(client);
      if (el) {
        el.style.setProperty('--cd', String(s?.cd ?? 0));
        el.classList.toggle('on', !!s?.on);
        el.classList.toggle('rest', !!s && s.cd > 0 && !s.on);
        el.classList.toggle('down', !s);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [client]);
  return (
    <div ref={ref} className="pu-chip space dg-strike" data-testid="dg-strike">
      <i className="dg-strike-cd" aria-hidden />
      <kbd className="pu-space">Space</kbd>
      <svg viewBox="0 0 16 16" aria-hidden>
        <path d="M14.5 1.5V3L7 10.5 5.5 9 13 1.5z" fill="currentColor" />
        <path d="M3.6 8.6l3.8 3.8M5.4 10.6 2.8 13.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        <circle cx="2.2" cy="13.8" r="1.1" fill="currentColor" />
      </svg>
      Strike
    </div>
  );
}

function BossBar({ boss }: { boss: NonNullable<DungeonData['boss']> }) {
  return (
    <div className="dg-boss" data-testid="dg-boss">
      <div className="dg-boss-name">{boss.name}{boss.stun ? <span className="dg-dazed"> · dazed</span> : null}</div>
      <div className="dg-boss-bar">
        <div className="dg-boss-fill" style={{ width: `${(100 * boss.hp) / boss.mx}%` }} />
        <i style={{ left: '33.3%' }} />
        <i style={{ left: '66.6%' }} />
      </div>
    </div>
  );
}

export function DungeonEnd({ client }: { client: GameClient }) {
  const d = dungeonData(client);
  const e = d?.end;
  if (!d || !e) return null;
  const rows = Object.entries(d.heroes).map(([id, h]) => ({ id: Number(id), h, name: client.end?.players.find((p) => p.id === Number(id))?.name ?? client.players.get(Number(id))?.name ?? 'Someone' }));
  rows.sort((a, b) => b.h.g - a.h.g);
  return (
    <div className="mode-end dg-end" data-testid="dg-end">
      <div className="dg-end-stats">
        <span><em>{clock(e.ticks)}</em>Time</span>
        <span><em>{e.kills}</em>Kills</span>
        <span><em>{e.gold}</em>Gold</span>
        <span><em>{e.deaths}</em>Deaths</span>
        {d.rooms > 1 && <span><em>{e.room} / {d.rooms}</em>Room</span>}
      </div>
      <table className="mini-table">
        <thead><tr><th>Player</th><th>Level</th><th>Kills</th><th>Gold</th><th>Deaths</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.id === client.you ? 'me' : ''}>
              <td>{r.name}</td><td>{r.h.lv}</td><td>{r.h.k}</td><td>{r.h.g}</td><td>{r.h.d}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
