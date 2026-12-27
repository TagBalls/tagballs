import { api } from './api';
import { getSettings } from './settings';
import { fillWhen } from '../../shared/reminders';

export function browserTz(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/* a reminder's text with {when} filled for this reader, now ("tomorrow at 8 pm") */
export const localWhen = (tpl: string, at: number, now = Date.now()) => fillWhen(tpl, at, now, browserTz(), getSettings().clock24 === true);

/* ---------- Web Push ---------- */

let keyAsk: Promise<string | null> | null = null;
export const pushKey = () => (keyAsk ??= api<{ key: string | null }>('/push/key').then((r) => r.key).catch(() => null));

/* push can work here: a browser with push, and a service worker in charge (production builds) */
export function pushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined' && !!navigator.serviceWorker.controller;
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

/* this browser's push subscription, if any */
export async function currentPush(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  try {
    return (await (await registration())?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

const keyBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/* Turns push on for this browser (asks for permission). An error message, or null when it worked. */
export async function enablePush(): Promise<string | null> {
  const key = await pushKey();
  if (!key || !pushSupported()) return 'Push isn’t available here.';
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission().catch(() => 'denied' as const);
  if (perm !== 'granted') return 'Blocked in your browser settings.';
  try {
    const reg = await registration();
    if (!reg) return 'Push isn’t available here.';
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    await api('/push/subscribe', { method: 'POST', body: { sub: sub.toJSON() } });
    return null;
  } catch (e) {
    return (e as Error).message || 'Couldn’t turn push on.';
  }
}

export async function disablePush() {
  const sub = await currentPush();
  if (!sub) return;
  await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe().catch(() => false);
}
