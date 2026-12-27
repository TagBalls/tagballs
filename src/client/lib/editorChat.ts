import { useSyncExternalStore } from 'react';
import type { CollabChatLine } from '../editor/collab';

interface EditorChat {
  lines: CollabChatLine[];
  /* your id in the session */
  you: number;
  say(text: string): boolean;
}
let cur: EditorChat | null = null;
const subs = new Set<() => void>();
export function setEditorChat(c: EditorChat | null) {
  if (c === cur) return;
  cur = c;
  subs.forEach((f) => f());
}
export const editorChatNow = () => cur;
export function onEditorChat(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
export function useEditorChat() {
  return useSyncExternalStore(onEditorChat, () => cur);
}

/* Open the chat panel on a channel from elsewhere (Enter in the editor; a dock tab) */
export type ChatAim = { kind: 'dm'; name: string } | { kind: 'game' } | { kind: 'group' } | { kind: 'editor' };
/* (null: the panel's own last tab) */
const aimSubs = new Set<(a: ChatAim | null) => void>();
export function openChatOn(a: ChatAim | null) {
  aimSubs.forEach((f) => f(a));
}
export function onChatAim(f: (a: ChatAim | null) => void) {
  aimSubs.add(f);
  return () => void aimSubs.delete(f);
}
