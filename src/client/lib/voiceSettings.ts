import { useSyncExternalStore } from 'react';
import { isGameVoiceChannel, isVoiceChannel, type GameVoiceChannel, type VoiceChannel } from '../../shared/voice';
import { getSettings, setSettings } from './settings';

interface VoiceSettings {
  /* voice chat at all: off, you hear nobody and nothing asks for the microphone */
  on: boolean;
  /* push to talk (hold the key) or open mic (talks when you're louder than the sensitivity) */
  mode: 'ptt' | 'open';
  channel: VoiceChannel;
  /* the channel you talk on in games, Team (the default) or All (the Voice channel key, a click on the pill's
     channel); the group page always talks to the group */
  gameCh?: GameVoiceChannel;
  /* Hear All channel: in games you hear Team and All at once (on, the default), or only the one you talk on */
  hearAll?: boolean;
  /* open mic: 0 picks up whispers, 1 only loud speech */
  sensitivity: number;
  /* input device id ('' = Auto: lib/micPick.ts) and output device id ('' = the system default; lib/audioOut.ts) */
  device: string;
  output: string;
  /* other players' voices, 0 to 1 */
  volume: number;
  /* every voice muted (the pill's speaker button, the voice panel) */
  muteAll: boolean;
  /* your team's voices muted in games (the voice panel; shared/voice.ts voicePeerMuted) */
  muteTeam?: boolean;
  talkLevel?: number;
  /* your own microphone muted (the Mute mic key, the pill's menu): nothing opens it until you unmute */
  micMuted?: boolean;
  /* microphones Auto opened that gave no signal at all (a built-in mic with the lid closed, say): Auto skips them
     (game/voiceMic.ts); picking one by hand still works */
  deadMics?: string[];
  /* the microphone Auto opened last time: kept while it's plugged in, so a device that just showed up (a phone
     nearby) never takes over (lib/micPick.ts) */
  lastMic?: string;
  /* (old: who you muted, now settings.ts voiceMuted; moved there once) */
  muted?: string[];
  /* 2 once voice became on by default (load) */
  v?: number;
}

/* the talking threshold: a level (an RTP audio level or a microphone's RMS, 0 to 1) from TALK_LEVEL_MIN to
   TALK_LEVEL_MAX, today's 0.012 by default; the slider runs on a log scale (0 to 1) */
export const TALK_LEVEL_DEFAULT = 0.012;
const TALK_LEVEL_MIN = 0.003;
const TALK_LEVEL_MAX = 0.2;
export const VOICE_DEFAULTS: VoiceSettings = { on: true, mode: 'ptt', channel: 'team', sensitivity: 0.35, device: '', output: '', volume: 0.9, muteAll: false, v: 2 };

const KEY = 'tagballs.voice';
const subs = new Set<() => void>();
let current: VoiceSettings = load();

function load(): VoiceSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<VoiceSettings>;
    const v = { ...VOICE_DEFAULTS, ...raw };
    v.mode = v.mode === 'open' ? 'open' : 'ptt';
    v.channel = isVoiceChannel(v.channel) ? v.channel : 'team';
    v.gameCh = isGameVoiceChannel(v.gameCh) ? v.gameCh : 'team';
    v.hearAll = v.hearAll !== false;
    v.sensitivity = clamp01(Number(v.sensitivity), VOICE_DEFAULTS.sensitivity);
    v.volume = clamp01(Number(v.volume), VOICE_DEFAULTS.volume);
    v.device = typeof v.device === 'string' ? v.device.slice(0, 200) : '';
    v.output = typeof v.output === 'string' ? v.output.slice(0, 200) : '';
    /* nothing saved: the default (on); a saved off stays off (see the top) */
    v.on = raw.on !== false;
    v.v = 2;
    v.muteAll = v.muteAll === true;
    v.muteTeam = v.muteTeam === true;
    v.talkLevel = Number.isFinite(Number(v.talkLevel)) ? Math.max(TALK_LEVEL_MIN, Math.min(TALK_LEVEL_MAX, Number(v.talkLevel))) : TALK_LEVEL_DEFAULT;
    v.micMuted = v.micMuted === true;
    v.lastMic = typeof v.lastMic === 'string' ? v.lastMic.slice(0, 200) : '';
    v.deadMics = Array.isArray(v.deadMics) ? v.deadMics.filter((x): x is string => typeof x === 'string').slice(-8) : [];
    if (Array.isArray(raw.muted)) v.muted = raw.muted.filter((x): x is string => typeof x === 'string').slice(0, 500);
    return v;
  } catch {
    return { ...VOICE_DEFAULTS };
  }
}
function clamp01(n: number, dflt: number) {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : dflt;
}

export const getVoiceSettings = () => current;
/* a change made in another tab of this browser (Settings open beside a game) applies here too */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    current = load();
    subs.forEach((s) => s());
  });
}

export function setVoiceSettings(patch: Partial<VoiceSettings>) {
  current = { ...current, ...patch, v: 2 };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* storage can be off: it still applies for this visit */
  }
  subs.forEach((s) => s());
}

export function subscribeVoiceSettings(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}

export function useVoiceSettings() {
  return useSyncExternalStore(subscribeVoiceSettings, () => current);
}

/* ---------- per-player voice mutes (settings.ts voiceMuted: the account's when signed in, else this browser's) ---------- */

const VOICE_MUTED_MAX = 300;
function mutedList(): string[] {
  const s = getSettings().voiceMuted;
  return Array.isArray(s) ? s : [];
}
/* the list from before it moved to the account settings: added to it once */
if (current.muted?.length) {
  const add = current.muted;
  setTimeout(() => {
    const had = mutedList();
    setSettings({ voiceMuted: [...new Set([...had, ...add.map((x) => x.toLowerCase())])].slice(-VOICE_MUTED_MAX) });
    setVoiceSettings({ muted: undefined });
  });
}

export const voiceMutedName = (name: string | null | undefined) => !!name && mutedList().includes(name.toLowerCase());
export function setVoiceMutedName(name: string, on: boolean) {
  const n = name.toLowerCase();
  const list = mutedList().filter((x) => x !== n);
  setSettings({ voiceMuted: on ? [...list, n].slice(-VOICE_MUTED_MAX) : list });
}

export const talkLevel = () => getVoiceSettings().talkLevel ?? TALK_LEVEL_DEFAULT;
export const talkLevelOf = (slider: number) => TALK_LEVEL_MIN * Math.pow(TALK_LEVEL_MAX / TALK_LEVEL_MIN, clamp01(slider, 0));
export const talkSliderOf = (level: number) => Math.log(Math.max(TALK_LEVEL_MIN, level) / TALK_LEVEL_MIN) / Math.log(TALK_LEVEL_MAX / TALK_LEVEL_MIN);

/* the microphone level a sensitivity asks for (RMS of the signal, 0 to 1): 0 → 0.005, 1 → 0.12 */
export const gateLevel = (sensitivity: number) => 0.005 * Math.pow(24, clamp01(sensitivity, 0.35));
