/* Builder run on the game page (game/minis/builder.ts draws the field): the line under the clock, and
   - the Builder's bar, bottom middle: the four pieces (1 to 4), the Bolt (Q) in its colour and icon, the casts left, and
     one line: why the outline is red, the room's last refusal, or the pile guard's pause
   - a runner's line: the rule in the head start, "Prize!" while holding one
   - between runs, the results card: who got home and their points, the Builder's, and who builds next
   Redrawn when the mode's data or the bar changes (checked each frame, nothing drawn when nothing changed). */
import { useEffect, useState } from 'react';
import { t } from '../../../i18n/t/game';
import { BUILD_KINDS, BUILD_PINS, type BuilderData } from '../../../shared/minis/builder';
import type { GameClient } from '../client';
import { BuilderClient } from './builder';

/* the room's and the check's reasons (English, server-rs builder.rs builder_check), as the bar says them */
function buildWhy(why: string): string {
  switch (why) {
    case 'Out of reach': return t('game.builder.why.reach');
    case 'Hits a wall': return t('game.builder.why.wall');
    case 'Too close to a ball': return t('game.builder.why.ball');
    case 'Too close to a spawn': return t('game.builder.why.spawn');
    case 'Too close to a prize': return t('game.builder.why.prize');
    case 'Too close to the exit': return t('game.builder.why.exit');
    case 'Can\'t build here': return t('game.builder.why.nobuild');
    case 'Pin it on the piece': return t('game.builder.why.pinOff');
    case 'Pin needs ground or a piece': return t('game.builder.why.pinNone');
    case 'Hits a piece': return t('game.builder.why.piece');
    case 'Out of casts this run': return t('game.builder.why.casts');
    case 'Wait a moment': return t('game.builder.why.wait');
    case 'Off the map': return t('game.builder.why.off');
    case 'Too much moving. Building waits.': return t('game.builder.paused');
  }
  const n = Number(/^\D*(\d+)/.exec(why)?.[1] ?? 0);
  if (/^\d+ joints in the room$/.test(why)) return t('game.builder.why.joints', { n });
  if (/^This point holds \d+ joints$/.test(why)) return t('game.builder.why.point', { n });
  if (/^This piece holds \d+ joints$/.test(why)) return t('game.builder.why.perPiece', { n });
  return why;
}
const kindName = (i: number) => (i === 0 ? t('game.builder.short') : i === 1 ? t('game.builder.long') : i === 2 ? t('game.builder.crate') : t('game.builder.bigcrate'));

const dataOf = (c: GameClient) => {
  const m = c.state.mode;
  return m?.k === 'mini' && m.id === 'builder' ? (m.data as BuilderData | undefined) : undefined;
};
/* the next Builder as the room picks it: the top scorer who hasn't built (the players' order on a tie) */
function nextBuilder(c: GameClient, built: ReadonlySet<number>): number | null {
  const pts = c.state.mode?.k === 'mini' ? c.state.mode.pts ?? {} : {};
  let best: [number, number] | null = null;
  for (const p of c.players.values()) {
    if (p.team !== 1 && p.team !== 2) continue;
    if (built.has(p.id)) continue;
    const v = pts[p.id] ?? 0;
    if (!best || v > best[1]) best = [p.id, v];
  }
  return best?.[0] ?? null;
}

export function BuilderHud({ client }: { client: GameClient }) {
  const [, bump] = useState(0);
  useEffect(() => {
    let raf = 0, seen: unknown = null, ver = -1;
    const frame = () => {
      const m = client.modeC instanceof BuilderClient ? client.modeC : null;
      const d = dataOf(client);
      if (d !== seen || (m && m.version !== ver)) {
        seen = d;
        ver = m?.version ?? -1;
        bump((n) => n + 1);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [client]);
  const st = client.state.mode;
  const d = dataOf(client);
  const m = client.modeC instanceof BuilderClient ? client.modeC : null;
  if (st?.k !== 'mini' || !d) return null;
  const mine = st.pts?.[client.you];
  const me = client.you;
  const building = !!m?.building();
  const runner = !d.b.includes(me) && (d.ph === 1 || d.ph === 2);
  return (
    <>
      <div className="mini-hud" data-testid="mini-hud">
        {(st.hud || mine !== undefined) && (
          <div className="mini-line">
            {st.hud && <span>{st.hud}</span>}
            {mine !== undefined && <span className="mini-mine">You {mine}</span>}
          </div>
        )}
      </div>
      {building && m && <BuildBar m={m} d={d} />}
      {runner && (d.h.includes(me) || d.ph === 1) && (
        <div className={`bld-note${d.h.includes(me) ? ' prize' : ''}`} data-testid="builder-note">{d.h.includes(me) ? t('game.builder.prize') : t('game.builder.rule')}</div>
      )}
      {d.ph === 3 && <Results client={client} d={d} built={m?.built ?? new Set()} />}
    </>
  );
}

function BuildBar({ m, d }: { m: BuilderClient; d: BuilderData }) {
  const g = m.ghost?.ok;
  const no = m.heardNo && performance.now() - m.heardNo.at < 2500 ? m.heardNo.why : null;
  const line = d.w ? t('game.builder.paused') : g && !g.ok ? buildWhy(g.why) : no ? buildWhy(no) : '';
  return (
    <div className="bld-bar" data-testid="build-bar" data-kind={m.kind} data-armed={m.armed ? 1 : 0} data-ok={g ? (g.ok ? 1 : 0) : ''}>
      <div className="bld-row">
        {BUILD_KINDS.map((k, i) => (
          <button key={k.id} type="button" className={`bld-piece${m.kind === i ? ' on' : ''}`} data-piece={k.id} onClick={() => m.pick(i)} title={kindName(i)}>
            <span className="bld-key">{i + 1}</span>
            <span className="bld-shape" style={{ width: `${Math.round(k.w * 9)}px`, height: `${Math.max(3, Math.round(k.h * 9))}px` }} />
            <span className="bld-name">{kindName(i)}</span>
          </button>
        ))}
        <button type="button" className={`bld-pin${m.armed ? ' on' : ''}`} data-pin="bolt" onClick={() => m.arm()} title={t('game.builder.bolt')}>
          <span className="bld-key">Q</span>
          <span className="bld-bolt" style={{ background: BUILD_PINS.bolt.color }} />
          <span className="bld-name">{t('game.builder.bolt')}{m.pins.length ? ` ${m.pins.length}` : ''}</span>
        </button>
        <span className="bld-left" data-testid="build-left">{t('game.builder.left', { n: d.cl })}</span>
      </div>
      <div className={`bld-why${line ? ' on' : ''}`} data-testid="build-why">{line || ' '}</div>
    </div>
  );
}

function Results({ client, d, built }: { client: GameClient; d: BuilderData; built: ReadonlySet<number> }) {
  const name = (id: number) => client.players.get(id)?.name ?? '?';
  const rows = [...d.res].sort((a, b) => b[2] - a[2] || (a[1] || 99) - (b[1] || 99));
  const next = d.r < d.n ? nextBuilder(client, built) : null;
  return (
    <div className="bld-card" data-testid="build-results">
      <b>{t('game.builder.results', { r: d.r, n: d.n })}</b>
      <ol>
        {rows.map(([id, place, pts]) => (
          <li key={id} data-id={id} data-place={place} data-pts={pts}>
            <span className="bld-who">{name(id)}</span>
            <span className="bld-what">{d.b.includes(id) ? t('game.builder.built') : place ? `#${place}` : t('game.builder.out')}</span>
            <span className="bld-pts">+{pts}</span>
          </li>
        ))}
      </ol>
      <div className="bld-next" data-testid="build-next">{next !== null ? t('game.builder.next', { name: name(next) }) : t('game.builder.last')}</div>
    </div>
  );
}
