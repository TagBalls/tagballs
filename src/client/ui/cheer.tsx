import type { GameClient } from '../game/client';
import { TEAM_SPEC } from '../../shared/constants';
import { CHEER_GROUP } from '../../shared/quickChat';
import './hud.css';

const LABEL: Record<string, [string, string]> = { gored: ['Red', 'chip cheer-red'], goblue: ['Blue', 'chip cheer-blue'], goboth: ['Both', 'chip'] };

export function CheerButtons({ client }: { client: GameClient }) {
  if (client.me?.team !== TEAM_SPEC) return null;
  return (
    <span className="watch-cheer" data-testid="watch-cheer">
      <span className="k">Cheer</span>
      {CHEER_GROUP.phrases.map((p) => (
        <button key={p.id} type="button" className={LABEL[p.id][1]} data-testid={`cheer-${p.id}`} title={p.text} onMouseDown={(e) => e.preventDefault()} onClick={() => client.send({ t: 'quick', id: p.id })}>
          {LABEL[p.id][0]}
        </button>
      ))}
    </span>
  );
}
