/* The editor's focus mode: the site header (and the phone tab bar) hidden so the editor gets the whole window.
   Remembered on this device. App.tsx reads it for the shell; the editor's top bar has the toggle. */
import { useSyncExternalStore } from 'react';

const KEY = 'tb.editor.focus';
const read = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};
let on = read();
const subs = new Set<() => void>();

export function setEditorFocus(v: boolean) {
  on = v;
  try {
    localStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* private mode: for this visit only */
  }
  for (const f of subs) f();
}

export const useEditorFocus = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => on,
  );

/* The editor's right panel (Map, Stamps, Check) folded away so the canvas gets the room: the status bar's toggle or
   the \ key. Remembered on this device. */
const PANEL_KEY = 'tb.editor.panelOff';
let panelOff = (() => {
  try {
    return localStorage.getItem(PANEL_KEY) === '1';
  } catch {
    return false;
  }
})();
const panelSubs = new Set<() => void>();

export function setEditorPanelOff(v: boolean) {
  panelOff = v;
  try {
    localStorage.setItem(PANEL_KEY, v ? '1' : '0');
  } catch {
    /* private mode: for this visit only */
  }
  for (const f of panelSubs) f();
}
export const editorPanelOff = () => panelOff;

export const useEditorPanelOff = () =>
  useSyncExternalStore(
    (f) => {
      panelSubs.add(f);
      return () => panelSubs.delete(f);
    },
    () => panelOff,
  );
