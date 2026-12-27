/* "Sign in with Google" in the browser: loads Google's script and renders its button. It only appears once the
 server has a Google client ID configured. */
import { api } from './api';

let config: Promise<{ googleClientId: string | null }> | null = null;
export const getConfig = () => (config ??= api<{ googleClientId: string | null }>('/config').catch(() => ({ googleClientId: null })));

let script: Promise<void> | null = null;
function loadScript() {
  return (script ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Google sign-in.'));
    document.head.appendChild(s);
  }));
}

interface GoogleId {
  initialize(o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: string }): void;
  renderButton(el: HTMLElement, o: Record<string, unknown>): void;
}

/* Renders Google's button into `el`; `onCredential` gets the signed ID token. Returns false if not set up. */
export async function renderGoogleButton(el: HTMLElement, onCredential: (credential: string) => void, text: 'continue_with' | 'signin_with' = 'continue_with') {
  const { googleClientId } = await getConfig();
  if (!googleClientId) return false;
  await loadScript();
  const gid = (window as unknown as { google?: { accounts?: { id?: GoogleId } } }).google?.accounts?.id;
  if (!gid) return false;
  gid.initialize({ client_id: googleClientId, callback: (r) => onCredential(r.credential) });
  gid.renderButton(el, { theme: 'filled_black', size: 'large', shape: 'pill', text, width: Math.min(360, el.clientWidth || 320) });
  return true;
}
