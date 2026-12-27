const VOICE_LINES = {
  one: 'One', two: 'Two', three: 'Three', four: 'Four', five: 'Five', six: 'Six', seven: 'Seven', eight: 'Eight', nine: 'Nine',
  go: 'Go', timeover: 'Time over', gameover: 'Game over', youwin: 'You win', youlose: 'You lose', tie: 'It’s a tie', hurryup: 'Hurry up',
  /* (overtime starting, sound.ts overtimeStart: the alarm only with the Voice off or the clip missing. Like oneminute, this
     clip is Piper's public-domain LJSpeech voice: Kenney's set has no "overtime".) */
  overtime: 'Overtime',
  /* (the game clock reaching 1:00, startCue.ts minuteCalled. Kenney's set has no "minute" or "remaining", so this one
     clip is a different voice: Piper's public-domain LJSpeech voice, lower and calmer than the rest
. Swap the file to change it; null here makes it silent.) */
  oneminute: 'One minute remaining',
} as const satisfies Record<string, string | null>;
type VoiceLine = keyof typeof VOICE_LINES;
/* the lines that have a clip */
export const VOICE_CLIPS = (Object.keys(VOICE_LINES) as VoiceLine[]).filter((k) => VOICE_LINES[k] !== null);
/* the clip to play for a line, or null when it has none */
export const voiceClip = (id: string): string | null => (id in VOICE_LINES && VOICE_LINES[id as VoiceLine] !== null ? `voice/${id}` : null);
