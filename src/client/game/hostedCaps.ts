/* What hosting can use here (game/hosted.ts): a browser with workers and WebSockets, and the desktop app's LAN bridge.
 Apart from hosted.ts so the game page's Host button (ui/hostedWhere.tsx) can ask without loading the host's room. */
import type { LanHostEvent } from './hostCore';

/* ---------- what the desktop app gives the page (desktop/src/preload.js) ---------- */

export type LanClientEvent = { t: 'open' | 'close'; id: number } | { t: 'msg'; id: number; data: string | Uint8Array } | { t: 'error'; id: number; msg: string };
export interface DesktopBridge {
  version: string;
  platform: string;
  host?: {
    start(code: string): Promise<{ port: number; addrs: string[] } | { error: string }>;
    stop(): void;
    send(id: number, data: string | Uint8Array): void;
    kick(id: number): void;
    on(fn: (e: LanHostEvent) => void): () => void;
  };
  lan?: {
    connect(url: string): Promise<number | { error: string }>;
    send(id: number, data: string | Uint8Array): void;
    close(id: number): void;
    on(fn: (e: LanClientEvent) => void): () => void;
  };
}
export const desktop = (): DesktopBridge | null => (typeof window !== 'undefined' ? ((window as unknown as { tagballsDesktop?: DesktopBridge }).tagballsDesktop ?? null) : null);
/* hosting runs in any browser with workers and WebSockets (the relay); the desktop app also takes LAN players */
export const canHost = () => typeof Worker !== 'undefined' && typeof WebSocket !== 'undefined';
/* players on the host's network connect straight to it: desktop app only (a page can't open a LAN server) */
export const canHostLan = () => !!desktop()?.host;
