/* The talking mark beside a name, in its channel's look (lib/voiceMarks.ts): a mic for Team, a globe for All, two
   people for Group, waves for Nearby, each in its tag's colour (ui/voiceNav.css), so the channel reads without the
   colour. Light: no voice code, so the chat panel's group (every page) and the group pages carry it.
   - VoiceMarkSpan: the mark itself, its slot kept while off; `pad`: between a chat line's name and its text.
   - MemberSpeakingMark / useMemberMark: a group member's (the group page, the lobby, the chat panel's group): Group
     from the group's call, else, in a game, the member's player on a channel you hear there; never on your own chat
     lines. */
import { VOICE_CHANNEL_LABEL, type VoiceChannel } from '../../shared/voice';
import { memberMark } from '../lib/voiceMarks';
import { useRoomTalkCh, useVoiceNow } from '../lib/voiceNow';
import { useGroupVoice } from '../game/groupVoiceStore';
import { useGroup } from '../lib/group';
import { IconGlobe, IconMic, IconPhone, IconUsers, IconWifi } from './icons';
import './voiceNav.css';

const GLYPH = { team: IconMic, all: IconGlobe, group: IconUsers, nearby: IconWifi, call: IconPhone } as const;

export function VoiceMarkSpan({ ch, slot = 'team', pad }: { ch: VoiceChannel | null; slot?: VoiceChannel; pad?: boolean }) {
  const on = !!ch;
  const c = ch ?? slot;
  const Glyph = GLYPH[c];
  const label = on ? `Talking (${VOICE_CHANNEL_LABEL[c]})` : undefined;
  return (
    <span className={`voice-mark c-${c}${pad ? ' pad' : ''}${on ? '' : ' off'}`} title={label} aria-label={label} aria-hidden={on ? undefined : true} data-testid="voice-mark" data-on={on ? 1 : 0} data-ch={on ? c : undefined}>
      <Glyph size={12} />
    </span>
  );
}

/* a group member's mark now (null: not talking on a channel you hear); `chat`: on a chat line (never yours) */
export function useMemberMark(id: number, user?: string, chat?: boolean): VoiceChannel | null {
  const g = useGroupVoice();
  const vn = useVoiceNow();
  const inGame = useRoomTalkCh();
  const you = useGroup().view?.you;
  return memberMark(id, { you, chat, selfSpeaking: vn.speaking, channel: vn.channel, peers: g.peers, user, inGame });
}

/* the mark beside a group member's name, its slot kept for everyone in the group's voice and anyone heard talking */
const memberHeard = new Set<number>();
export function MemberSpeakingMark({ id, user, chat, pad }: { id: number; user?: string; chat?: boolean; pad?: boolean }) {
  const ch = useMemberMark(id, user, chat);
  const you = useGroup().view?.you;
  const g = useGroupVoice();
  if (chat && id === you) return null;
  if (ch) memberHeard.add(id);
  if (!ch && !(g.on && (id === you || g.peers.some((p) => p.id === id))) && !memberHeard.has(id)) return null;
  return <VoiceMarkSpan ch={ch} pad={pad} />;
}
