import { useSyncExternalStore } from 'react';

let note: { text: string; until: number } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

/* from an /api/voice/ice answer: its note and retry (s), or none (the relay came back) */
export function setRelayNote(text?: unknown, retrySec?: unknown) {
  clearTimeout(timer);
  if (typeof text !== 'string' || !text) {
    if (note) {
      note = null;
      tell();
    }
    return;
  }
  const ms = Math.min(86_400, Math.max(1, Number(retrySec) || 60)) * 1000;
  note = { text: text.slice(0, 200), until: Date.now() + ms };
  timer = setTimeout(() => {
    note = null;
    tell();
  }, ms);
  tell();
}

const relayNoteNow = () => (note && Date.now() < note.until ? note.text : null);

export function useRelayNote(): string | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    relayNoteNow,
  );
}
