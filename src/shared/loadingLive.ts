export const PRECACHE_CORE_LIVE = true;
/* ROOM_WORKER_EARLY_LIVE: a page whose game runs its room in this tab (the Sandbox, the tutorial) starts the
   room's worker as it opens (App.tsx, game/roomWorker.ts), so the worker's script (about 600 KB) downloads and starts
   alongside the page's own code instead of after it; the game takes that worker. Off: the game starts its worker when
   it's made, as before. */
export const ROOM_WORKER_EARLY_LIVE = true;
/* EARLY_SOCKET_LIVE: a fresh load of an online game's address (/play, /watch, /g/<code>) opens the game's socket as the
   page starts (App.tsx, game/earlySocket.ts), so finding the game and the room's first messages happen while the game's
   code downloads; the game takes that socket and what came on it when it starts (same address only). Off: the game
   opens its socket once its code has run and the account is known, as before. */
export const EARLY_SOCKET_LIVE = true;
export const EARLY_GOTO_LIVE = (globalThis as { __TB_EARLY_GOTO?: boolean }).__TB_EARLY_GOTO ?? true;
export const GAME_READY_LIVE = true;
/* CLIPS_AFTER_FRAME_LIVE: a game's recorded clips (9 horns and the 18 announcer lines, about 340 KB of mp3 fetched and
   decoded) load once its first frame with the map is drawn and the page is idle (pages/Play.tsx), not as the game page
   mounts, where they shared the line and the main thread with joining. A key press still loads them at once, and a
   clip asked for before it's in plays as soon as it is. Off: as the page mounts, as before. */
export const CLIPS_AFTER_FRAME_LIVE = true;
/* WASM_GAME_PRELOAD_LIVE: a fresh load of an online game's address (/play, /g/<code>) starts downloading the game's
   WebAssembly with the document, at low priority: index.html's first script adds a preload for room_rs.wasm (the Rust
   room and predictor) on those addresses only (vite.config.ts tagballs-font-preload), and the page's
   loader (client/lib/wasmSources.ts) takes those downloads when the app has booted. Before,
   the module was asked for only once the entry had run and three more files had come (lib/physicsReady.ts
   prefetchRoomRs). Off: as before. Build-time. */
export const WASM_GAME_PRELOAD_LIVE = true;
export const WASM_IDLE_LIVE = true;
export const MAP_EDITS_LATE_LIVE = true;
export const PLAY_PARTS_LATE_LIVE = true;
/* MINIS_LATE_LIVE: the mini-games' browser code (their prediction, drawing, HUDs and end screens: game/minis/all.ts,
   about 20 KB compressed) is its own file, fetched only when a mini-game plays: the game client asks for it when the
   room's map is one (client.ts setMap) and the first frame waits for it (pages/Play.tsx). Off: it loads as the game
   page's code runs, and every game's first frame waits for it. */
export const MINIS_LATE_LIVE = true;
/* SOUNDS_FIRST_LIVE: of a game's recorded clips (after its first frame: CLIPS_AFTER_FRAME_LIVE), the countdown, "go",
   the kickoff and one cheer and one groan (a cap) come first, and the rest (horns, the other lines and crowd takes)
   once those are in and the page is idle (game/sound.ts preloadClips). Off: all 33 at once. */
export const SOUNDS_FIRST_LIVE = true;
