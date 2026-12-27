/* A bot's tag beside its name (scoreboard, lists, replays): "Elite bot", tinted by level. */
import type React from 'react';
import { botTagText, type PlayerInfo } from '../../shared/protocol';

/* `short`: the level only ("Expert"), the full words in its tooltip (the lobby's cards, where the robot head beside the
   name already says bot) */
export function BotTag({ p, short }: { p: Pick<PlayerInfo, 'bot' | 'botLevel'>; short?: boolean }) {
  if (!p.bot) return null;
  const text = botTagText(p);
  return <span className={`bot-tag${p.botLevel ? ` bl-${p.botLevel}` : ''}`} title={short ? text : undefined}>{short && p.botLevel ? text.replace(/ bot$/, '') : text}</span>;
}

const BOT_TINT: Record<string, string> = { trainee: '#aab3c5', rookie: '#6cd48a', regular: '#6aa8ff', elite: '#b98cff', expert: '#ffcc4d' };
export function FlairSlot({ p, size = 15, children }: { p: Pick<PlayerInfo, 'bot' | 'botLevel' | 'flair'>; size?: number; children?: React.ReactNode }) {
  if (p.bot && !p.flair) {
    const c = BOT_TINT[p.botLevel ?? ''] ?? '#aab3c5';
    return (
      <span className="flair-slot" style={{ width: size, height: size }} title={botTagText(p)}>
        <svg width={size} height={size} viewBox="0 0 13 13" aria-hidden>
          <rect x="1.5" y="3.5" width="10" height="8" rx="2.4" fill={c} />
          <rect x="6" y="0.8" width="1" height="2.8" fill={c} />
          <circle cx="6.5" cy="0.9" r="0.9" fill={c} />
          <rect x="3.6" y="6" width="1.8" height="1.8" fill="#14182a" />
          <rect x="7.6" y="6" width="1.8" height="1.8" fill="#14182a" />
          <rect x="4.6" y="9" width="3.8" height="0.9" fill="#14182a" />
        </svg>
      </span>
    );
  }
  return <span className="flair-slot" style={{ width: size, height: size }}>{children}</span>;
}
