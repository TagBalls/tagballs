import { createRoot } from 'react-dom/client';
import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { usePageReady } from './lib/pageReady';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
/* the game canvas draws names in Inter; ask for it now so the first frames don't fall back to a system font */
void document.fonts?.load('650 12px "Inter Variable"').catch(() => {});
import './coreCss';
/* Settings > Accessibility: color vision, reduce motion (lib/a11yApply.ts), before the first paint */
import './a11y.css';
import { startA11y } from './lib/a11yApply';
startA11y();
import App from './App';
import { langReady, startLang, useLang } from './lib/i18n';
/* the picture scenes' file list (page only: import.meta.glob), handed to game/scenes/files.ts */
import './game/scenes/pictureFiles';
import { refreshMe, useMe } from './lib/me';
import { useSettings } from './lib/settings';

import { keepOffline, registerSW } from './lib/pwa';

import { sayHello } from './lib/hello';
import { installFreezeCols } from './lib/freezeCols';
import { groupState, subscribeGroup } from './lib/group';
import { currentVoiceGame, subscribeVoiceGame } from './lib/voiceGame';
import { socialState, subscribeSocial } from './lib/social';
import { setRemovedIds } from '../shared/removedMaps';
import type { MapDef } from '../shared/map';
import { loadSources, pageNeedsSources, prefetchRoomRs, prefetchWasmIdle } from './lib/physicsReady';
import { MAP_EDITS_LATE_LIVE, WASM_IDLE_LIVE } from '../shared/loadingLive';
import { setPendingOverrides } from '../shared/mapOverridesPending';
import { HUD_CONTAIN, PAGE_ANIM } from '../shared/clientPerfLive';
import { isDevGame } from './dev/devGame';
import { startCornerDock } from './lib/cornerDock';
import { onNavigate } from './lib/router';
/* the report dialog's backdrop (ui/mapReports.core.css): last, where the first load had it (after the app's own styles) */
import './ui/mapReports.core.css';
import { useCall } from './game/callStore';

/* Thumbnails and previews draw with the chosen pack and Map deco settings: render.ts applies them when it loads
   (game/renderLoad.ts) */

void refreshMe();
/* the page's always-on pulses on the compositor (shared/clientPerfLive.ts PAGE_ANIM; styles.css, game.css anim-gpu) */
if (PAGE_ANIM) document.body.classList.add('anim-gpu');
/* the game's toasts in a box of their own (HUD_CONTAIN; game.css hud-contain) */
if (HUD_CONTAIN) document.body.classList.add('hud-contain');
/* the offline mode: the service worker (pwa/sw.js) caches the game for offline play; production builds only */
registerSW();
keepOffline();

installFreezeCols();
setTimeout(sayHello, 1500);
/* voice (game/voiceHost.ts): the app's, not a page's. Loaded once there's a game with voice or a group, then it stays:
   the game's chat follows the game, the group's the group, on every page */
{
  let done = false;
  const go = () => {
    if (done || (!groupState().code && !currentVoiceGame() && !socialState().poll?.vc)) return;
    done = true;
    unGroup();
    unGame();
    unCall();
    void import('./game/voiceHost').then((m) => m.startVoiceHost());
  };
  const unGroup = subscribeGroup(go);
  const unGame = subscribeVoiceGame(go);
  /* (a voice call ringing you, or one you're in after a reload: game/callMesh.ts) */
  const unCall = subscribeSocial(go);
  go();
}
void fetch('/api/map-overrides')
  .then((r) => (r.ok ? r.json() : null))
  .then((r: { overrides?: Record<string, MapDef>; removed?: string[] } | null) => {
    /* (held until shared/maps loads with a page that uses it, MAP_EDITS_LATE_LIVE; it was loaded here for them) */
    if (r?.overrides && Object.keys(r.overrides).length) {
      if (MAP_EDITS_LATE_LIVE) setPendingOverrides(r.overrides);
      else void import('../shared/maps').then((m) => m.setBuiltinOverrides(r.overrides!));
    }
    if (Array.isArray(r?.removed)) setRemovedIds(r.removed);
  })
  .catch(() => {});
const SocialLayer = lazy(() => import('./ui/social').then((m) => ({ default: m.SocialLayer })));
/* the call card top right (ui/callPanel.tsx), loaded only while there is something to show: a ring, a call, a line */
const CallCard = lazy(() => import('./ui/callPanel').then((m) => ({ default: m.CallCard })));
function CallCardHost() {
  const c = useCall();
  /* (once loaded it stays: a refused Accept's line is the card's own) */
  const [on, setOn] = useState(false);
  const want = !!(c.rings.length || c.id || c.note);
  useEffect(() => void (want && !on && setOn(true)), [want, on]);
  return want || on ? <CallCard /> : null;
}

const OfflineSync = lazy(() => import('./ui/offline').then((m) => ({ default: m.OfflineSync })));
const FeedbackHost = lazy(() => import('./ui/feedback').then((m) => ({ default: m.FeedbackHost })));

function PetPanelGate() {
  const me = useMe();
  const other = undefined;
  return null;
}
function StaffCallGate() {
  return null;
}
function LoadoutGate() {
  const me = useMe();
  const picked = useSettings().activeKeyLoadout;
  const want = !!me || !!picked;
  const [on, setOn] = useState(false);
  useEffect(() => void (want && !on && setOn(true)), [want, on]);
  return want || on ? null : null;
}
/* (they start loading once the page has drawn: lib/pageReady.ts) */
function AfterPage({ children }: { children: ReactNode }) {
  return usePageReady() ? <Suspense fallback={null}>{children}</Suspense> : null;
}
/* Where the game's Rust modules are (lib/physicsReady.ts: a small chunk of code), asked for as a game's page opens, at
   boot or on the first move to one, so the game's first message doesn't wait for it (the game asks itself otherwise; a
   failed load shows "Can't reach TagBalls" and retries). The page loads no Box2D any more: prediction is the
   Rust predictor's (pred-f), so a site page loads nothing here. */
pageNeedsSources();
const gamePageAt = (path: string) => /^\/(play|watch|sandbox|tutorial|editor)(\/|$)|^\/(g|h)\//.test(path) || isDevGame(path);
{
  if (gamePageAt(location.pathname)) loadSources();
  else {
    const off = onNavigate(() => {
      if (!gamePageAt(location.pathname)) return;
      off();
      loadSources();
    });
  }
}

/* the Rust room's module once a Play page or a game's page is open (lib/physicsReady.ts prefetchRoomRs): at boot, or on
   the first move to one */
{
  const playPage = (path: string) => /^\/(play|games)(\/|$)|^\/g\//.test(path);
  if (playPage(location.pathname)) prefetchRoomRs();
  else {
    const off = onNavigate(() => {
      if (!playPage(location.pathname)) return;
      off();
      prefetchRoomRs();
    });
  }
}

/* the game's WebAssembly into the HTTP cache from a first page that isn't a game, once it has drawn, loaded and gone
   idle (lib/physicsReady.ts prefetchWasmIdle, shared/loadingLive.ts WASM_IDLE_LIVE): a production build, or a test's
   __TB_WASM_IDLE */
{
  const asked = (globalThis as { __TB_WASM_IDLE?: boolean }).__TB_WASM_IDLE;
  if (WASM_IDLE_LIVE && (asked ?? import.meta.env.PROD) && !gamePageAt(location.pathname)) prefetchWasmIdle();
}

/* the bottom-right dock's place, worked out once for every corner part (lib/cornerDock.ts) */
startCornerDock((f) => void onNavigate(f));

/* the app's root draws again when the language changes or a chunk of it arrives (lib/i18n.ts), and so every page
   (its elements are made here, not passed in, so none is skipped as unchanged) */
function Root() {
  useLang();
  return (
    <>
      <App />
      
      {/* site update notices, the Updated toast and the outage screen (ui/deployNotice.tsx) */}
      
      <AfterPage>
        <SocialLayer />
        {/* a voice call ringing you or yours ringing out (ui/callPanel.tsx) */}
        <CallCardHost />
        <StaffCallGate />
        <PetPanelGate />
        
        <LoadoutGate />
        <OfflineSync />
        {/* the Feedback form and its key, on every page and in games (ui/feedback.tsx) */}
        <FeedbackHost />
      </AfterPage>
    </>
  );
}
const host = document.getElementById('root') as HTMLElement & { tbRoot?: ReturnType<typeof createRoot> };
const draw = () => (host.tbRoot ??= createRoot(host)).render(<Root />);
/* English draws at once; another language waits for its first chunk, a moment at most, so the first paint is in it */
if (startLang === 'en') draw();
else void Promise.race([langReady, new Promise((r) => setTimeout(r, 600))]).then(draw);
