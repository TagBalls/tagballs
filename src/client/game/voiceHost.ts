import { currentMe, subscribeMe } from '../lib/me';
import { currentVoiceGame, subscribeVoiceGame } from '../lib/voiceGame';
import { getVoiceSettings, subscribeVoiceSettings } from '../lib/voiceSettings';
import type { GameClient } from './client';
import { startGroupVoice } from './groupVoice';
import { startCalls } from './callMesh';
import { VoiceChat, setActiveVoice } from './voice';

let started = false;
let vc: VoiceChat | null = null;
let vcFor: GameClient | null = null;

function sync() {
  const c = currentVoiceGame();
  /* (once we know who you are: an account, or a guest, who listens) */
  const want = c && getVoiceSettings().on && currentMe() !== undefined ? c : null;
  if (want === vcFor) return;
  if (vc) {
    vc.stop();
    vc.destroy();
    vc = null;
    setActiveVoice(null);
  }
  vcFor = want;
  if (!want) return;
  vc = new VoiceChat(want);
  setActiveVoice(vc);
  /* tests (scripts/voice-e2e.mjs) */
  if (import.meta.env.DEV) (window as unknown as { __tbVoice?: VoiceChat }).__tbVoice = vc;
  void vc.start();
}

export function startVoiceHost() {
  if (started) return;
  started = true;
  subscribeVoiceGame(sync);
  subscribeVoiceSettings(sync);
  subscribeMe(sync);
  startGroupVoice();
  startCalls();
  sync();
}
