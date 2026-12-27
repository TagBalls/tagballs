const over = (globalThis as { __TB_PERF?: Record<string, boolean> }).__TB_PERF ?? {};
const on = (name: string, live: boolean) => (typeof over[name] === 'boolean' ? over[name] : live);
/* RUN_CLOCK_CANVAS (perf7): while a run's clock is running, its digits (hundredths: new text every frame) are drawn on a
   small canvas inside the pill (game/runHud.tsx), in the pill's own font, size and color, each digit at the tabular
   width, the baseline where the line box puts it. Setting the pill's text node every frame (REACT_QUIET) still laid
   out and painted the page each frame: measured on the Sandbox levels at 10x CPU, 1.5 to 2 ms of an 18 ms frame
   (LocalFrameView::performLayout, PrePaint, Paint, Layerize, Commit); a canvas's new picture costs the compositor only.
   The idle and finished clock is the text it always was. Off: the text node as before. */
export const RUN_CLOCK_CANVAS = on('RUN_CLOCK_CANVAS', true);
const MARK_PATHS = on('MARK_PATHS', true);
export const BACKDROP_CULL = on('BACKDROP_CULL', true);
export const BACKDROP_CULL_GPU = on('BACKDROP_CULL_GPU', false);
export const BACKDROP_CACHE = on('BACKDROP_CACHE', true);
const PICK_CACHE = on('PICK_CACHE', true);
export const BACKDROP_CACHE_GPU = on('BACKDROP_CACHE_GPU', false);
/* NETSTAT_CANVAS (perf8): the ping meter's graph (the last 40 round trips, drawn once a second) is painted on a 64 x 18
   canvas (pages/Play.tsx NetGraph) instead of 40 SVG rects that React diffed and the page laid out each second: measured
   at 10x CPU, that second's commit was 6.5 ms. The bars' colors come from the same CSS (game.css --ng-good, --ng-ok,
   --ng-bad), at the same places and sizes. Off: the SVG as before. */
export const NETSTAT_CANVAS = on('NETSTAT_CANVAS', true);
export const AUTO_SLOW_FRAMES = on('AUTO_SLOW_FRAMES', true);
export const REACT_QUIET = on('REACT_QUIET', true);
export const SNAP_PER_FRAME = on('SNAP_PER_FRAME', false);
/* HUD_SEL (perf5c): the parts of the game page that rendered again on every message the client emitted for (the
   <Live> children: the rules toast, the mode line, the script rows and callouts, the mini card, the voice marks, the
   look note, the host and group panels, the moderation mark; and the leave button, the empty-game and concede tips,
   the uneven-teams mark) each compare what they read (pages/Play.tsx Sel and their useClientSel picks) and render only
   when that changed. The lobbies (a private room's) still render per message. Measured at 10x CPU on harbor with
   bots: an event brought about 2 commits of 5 to 9 ms, mostly these. Off: per message, as before. */
export const HUD_SEL = on('HUD_SEL', true);
/* REPLAY_SKIP: a snapshot whose every ball and prop is exactly what prediction already had for that tick, with nothing
   predicted in flight, skips the rewind and replay (game/replaySkip.ts; client.ts skipWhy, skipped). Measured at 10x
   CPU the replay was 15 to 25 ms of each frame on the lab maps, and 97 to 100% of snapshots match. */
export const REPLAY_SKIP = on('REPLAY_SKIP', true);
/* REPLAY_SKIP_ONLINE: the skip in online games too (off: only games in this tab, the Sandbox, the tutorial,
   whose room runs the same code a tick away). lag-test at 150 ms with 1% loss passed with it on; its tails (others'
   drawn error p99) ran wider in two of three runs, within the noise of bots and loss but not shown equal. */
export const REPLAY_SKIP_ONLINE = on('REPLAY_SKIP_ONLINE', true);
export const SNAP_AFTER_STEP = on('SNAP_AFTER_STEP', true);
export const SNAP_BACKLOG = on('SNAP_BACKLOG', true);
export const SNAP_BACKLOG_MS = 25;
export const SNAP_BACKLOG_HOLD = 150;
export const SNAP_BACKLOG_BEFORE = on('SNAP_BACKLOG_BEFORE', true);
export const HITCH_ONCE = on('HITCH_ONCE', false);
export const HITCH_ONCE_TICKS = 4;
export const AUTO_SOFT = on('AUTO_SOFT', true);
export const AUTO_FAST = on('AUTO_FAST', true);
export const AUTO_FAST_MS = 20;
export const AUTO_FAST_SHARE = 0.2;
export const AUTO_HZ_FLOOR = on('AUTO_HZ_FLOOR', true);
/* AUTO_OLD_OFF (hi-refresh): the first Auto's frame watch (pages/Play.tsx: Fewer effects after 1.5 s of frames over
   21 ms, a quality step after that) still ran under AUTO2 and AUTO3 with Auto picked, and their tick put the picture back
   on the next frame: one frame without shadows in 3D, the floor light-up and full particles in 2D (render.ts fxTrim),
   each time a slow computer crossed its line. On: it runs only without AUTO2, as its toast already did. */
export const AUTO_OLD_OFF = on('AUTO_OLD_OFF', true);
/* SLOW_START: a computer with 4 or fewer cores, or 4 GB or less (navigator.hardwareConcurrency, deviceMemory: most
   Chromebooks), starts Auto quality one step down, at "fewer effects" (render.ts fxTrim) instead of everything on; Auto
   steps back up after 20 smooth seconds as ever, so a quick 4-core machine gets the full look within half a minute,
   and a slow one is spared the first seconds of dropped frames before Auto's first step. Only with quality Auto. */
export const SLOW_START = on('SLOW_START', true);
export const slowDevice = () => typeof navigator !== 'undefined' && ((navigator.hardwareConcurrency || 8) <= 4 || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4);
export const AUTO_LIGHT = on('AUTO_LIGHT', true);
/* prediction (client.frame's stepping and the snapshot replays: game/client.ts predMs) heavy enough for the Light step:
   at least this share of the last 15 s of wall time */
export const AUTO_LIGHT_PRED = 0.12;
/* netauto2: Light sooner where it's plainly needed. A device the slow-start class marks slow (slowDevice: 4 or fewer
   cores or 4 GB or less) or whose canvas is drawn in software, with prediction at least this share of the last 15 s,
   takes the Light step on its first breach, before the drawing steps left (game/autoNotch.ts nextStep early); at 16x
   CPU the first round took 232 s to reach Light through every drawing step. And Light that helped on a device starts
   on there the next visit (autoNotch.ts visitSteps; the visit's step up comes off the drawing steps), recovery as
   before: after 60 s smooth it is the first step to come back off. */
export const AUTO_LIGHT_EARLY = 0.25;
export const AUTO_LIGHT_ANY = on('AUTO_LIGHT_ANY', true);
export const AUTO_LIGHT_ANY_SHARE = 0.35;
/* Event spikes (measured at 10x CPU: a pop's or cap's frame ran 40 to 100 ms; a return's 15 to 25 ms):
   - REACT_TRANSITIONS: the game page's re-renders for the game state, toasts and callouts run as React transitions,
     meant to slice a 25 ms HUD render (at 10x) over a few frames. Measured no better (the frame loop's own state
     updates entangle with the transition and it renders in one task anyway): off.
   - HUD_MEMO: the HUD parts that don't change (flag chips, toast glyphs, team dots, the ping graph) render only when
     their own inputs change, not on every page render.
   - SOUND_CACHE: the noise bursts in the sounds (pops, grabs, boosts) come from a few buffers made once instead of a
     fresh random buffer each time (at 10x a pop's sound alone took 22 ms to make).
   - SPLAT_TRIM: at Auto's "fewer effects" step the floor splat is the simple one (as at Low quality already). */
export const REACT_TRANSITIONS = on('REACT_TRANSITIONS', false);
export const HUD_MEMO = on('HUD_MEMO', true);
export const SOUND_CACHE = on('SOUND_CACHE', true);
export const SPLAT_TRIM = on('SPLAT_TRIM', true);
/* HUD_FINE (perf5b): the page's coarse key (HUD_SPLIT) and the score bar and team dots compare what they show (who is
   on which team, who carries a flag, the score, the phase) instead of the players map and the state object, which the
   client replaces on every 'players' or 'state' message: a pop, a grab or a return brought a stats update, so the
   whole page and the score bar rendered again on each (measured at 10x: about 2 commits and 7 to 9 ms an event). */
export const HUD_FINE = on('HUD_FINE', true);
/* HUD_SPLIT (perf5): the game page no longer renders again on every message the client emits for. It renders when
   something its own markup reads has changed (pages/Play.tsx coarseKey: room, map, players, you, the phase, the pause,
   the lives, the mode...); the parts that read the live game state have their own subscriptions (game/useClient.ts):
   the score bar with its flag chips and team dots, the toasts, the center callout, the powerup bar, and every other
   part that reads the client (wrapped in <Live>, rendering again per message as the whole page did). Measured at 10x
   CPU: a grab or return re-rendered the whole page two or three times at 25 ms each. */
export const HUD_SPLIT = on('HUD_SPLIT', true);
export const SOUND_WARM = on('SOUND_WARM', true);
export const FX_FAR = on('FX_FAR', true);
export const SOUND_BAKE = on('SOUND_BAKE', true);
export const PARTICLE_BUDGET = on('PARTICLE_BUDGET', true);
export const FLAIR_TRIM = on('FLAIR_TRIM', true);
export const BANNER_TRIM = on('BANNER_TRIM', true);
/* SPLAT_POOL (perf12): a pop's floor splat (game/splats.ts makeSplat: a Path2D of 60 to 100 drops, 1.5 to 10 ms at 10x
   in the pop's own frame) comes from a pool of marks made ahead in idle time, one per color, design and speed band,
   built round the origin and placed by a translate (and the throw's direction by a rotate) when drawn; the pool refills
   in idle time. The first pop of a new kind is made in its frame as before. The crowd's cheer and aww (a cap) are baked
   like the other one-shots (SOUND_BAKE). */
export const SPLAT_POOL = on('SPLAT_POOL', true);
const HORN_WARM = on('HORN_WARM', true);
export const FEATURE_SPRITES = on('FEATURE_SPRITES', true);
/* PARTICLE_BATCH (perf14): a frame's round and square particles (a pop's bits, a cap's confetti and burst, sand) are drawn
   in groups of one color and one of 16 alpha levels, one path and one fill per group (game/render.ts updateEffects),
   instead of a beginPath, an arc and a fill each: a cap's 180 bits were 540 calls, now about 20. The fade steps in 16ths
   instead of gliding. Bubbles and sparks (strokes) draw as before. */
export const PARTICLE_BATCH = on('PARTICLE_BATCH', true);
export const LABEL_MEMO = on('LABEL_MEMO', true);
export const AUTO2 = on('AUTO2', true);
export const PAGE_ANIM = on('PAGE_ANIM', true);
export const ALLOC_TRIM = on('ALLOC_TRIM', true);
export const TRAIL_ALPHA = on('TRAIL_ALPHA', true);
export const RUN_CLOCK_GLYPHS = on('RUN_CLOCK_GLYPHS', true);
/* HUD_CONTAIN (perf16): the toasts' box has a fixed size (half the game's width, the room it had; no height) and layout
   containment, so a toast coming or going lays out that box only: before, each laid out the whole page (263 objects,
   5 ms at 6x, often in the very frame of the event that made the toast). The same place and look (game.css). */
export const HUD_CONTAIN = on('HUD_CONTAIN', true);
/* AUTO_SKIP_NOOP (perf16): Auto's controller (AUTO2) passes over a step that does nothing on this screen, 1x pixels on a
   1x screen (game/autoNotch.ts autoNoop, autoStep), undoes a step that gained nothing back to where it began, and when
   it tries again from there (still under 50 fps) goes one step further each time. Before, on a 1x screen (most
   Chromebooks at 1366 x 768) the first step measured no gain, was undone, and every 3 s the same step was tried and
   undone again: measured at 10x on the busy 4 v 4, it went back and forth between notches 1 and 2 for 40 s (the
   picture's size flipping each time) and the steps that help came late or not at all. */
export const AUTO_SKIP_NOOP = on('AUTO_SKIP_NOOP', true);
export const AUTO3 = on('AUTO3', true);
export const AUTO_CALM = on('AUTO_CALM', true);
export const AUTO_FLOOR = on('AUTO_FLOOR', true);
export const VOICE_LEVEL_QUIET = on('VOICE_LEVEL_QUIET', true);
export const FLAG_SPRITES = on('FLAG_SPRITES', false);
export const BALL_GRAD = on('BALL_GRAD', true);
export const HEAT_ALPHA = on('HEAT_ALPHA', true);
export const FEATURE_SPRITES_MORE = on('FEATURE_SPRITES_MORE', false);
/* ALLOC_FRAME: fewer new objects
   a frame in the game loop: Light's knocks (game/lightKnocks.ts) refill one map of the last update's balls and read
   one table of the four ways to a wall, instead of a new map, its pairs and four lists a ball an update; a feature
   sprite's size-and-theme part of its key (render.ts spriteSk) kept while they stay the same, instead of a new text a
   feature a frame. The same knocks and pictures. */
export const ALLOC_FRAME = on('ALLOC_FRAME', true);
export const GC_FEATS = on('GC_FEATS', true);
export const GC_DRAW = on('GC_DRAW', true);
export const GC_VIEW = on('GC_VIEW', true);
export const GC_PREDICT = on('GC_PREDICT', true);
export const GC_PAGE = on('GC_PAGE', true);
export const GC_NET = on('GC_NET', true);
export const PHASE_SET = on('PHASE_SET', true);
export const GC_FINALE = on('GC_FINALE', true);
export const GC_FX = on('GC_FX', true);
export const DRAW_BACKEND = on('DRAW_BACKEND', true);
export const SPRITE_STORE = DRAW_BACKEND && on('SPRITE_STORE', true);
const TRAIL_BATCH = on('TRAIL_BATCH', true);
export const FEAT_INDEX = on('FEAT_INDEX', true);
export const BALL_INDEX = on('BALL_INDEX', true);
export const SCENE_BUDGET = on('SCENE_BUDGET', true);
export const CROWD_LABELS = on('CROWD_LABELS', true);
export const CROWD_AUTO = on('CROWD_AUTO', true);
/* CT_CULL (render-perf): contraptions (game/contraptionArt.ts drawContraptions) find each body's reach from parts kept
   per body object, and one out of view is passed over before its save, line reset and restore. Before, every
   contraption on the map, seen or not, had its parts looked up by the body's JSON text each frame: on Lab: Big and Lab:
   Gravity at 4x CPU the contraptions were 21% and 19% of the draw, two fifths of it that lookup. The same pixels (a body
   out of view drew nothing). Off: as before. */
export const CT_CULL = on('CT_CULL', true);
export const V3D_PIXELS = on('V3D_PIXELS', true);
export const SHARP_CELLS = on('SHARP_CELLS', true);

export const PROBE_START = on('PROBE_START', true);
export const PROBE_MID_STEPS = 4;
export const PROBE_UP_MS = 8000;

/* FLOOR_SUB (perf-3d-floor): a 3D view's floor picture (the 2D renderer's frame of the floor around the camera, painted
   every frame) goes to the graphics card only where it changed (game/view3d/floorUpload.ts, game/floorDirty.ts): the
   texture is a ring the picture wraps round, so a camera move sends only the strip coming into view, and a frame where
   nothing on the floor changed sends nothing. Sending the whole picture every frame was 100 to 136 ms of each second
   on a slow stand-in (software WebGL, CPU 6x). Off: the whole picture every frame, as before.
   FLOOR_SUB_DATA: with WebGL drawn in software, each changed part is read from the canvas (getImageData) and sent as
   pixels; off: sent from the canvas with WebGL 2's sub-rectangle (as with a GPU, where the copy stays on the card). */
export const FLOOR_SUB = on('FLOOR_SUB', true);
export const FLOOR_SUB_DATA = on('FLOOR_SUB_DATA', true);
/* AUTO_3D_ORDER (render-3d-lag): while a 3D view draws, Auto tries the steps that make the 3D view cheaper first: 1x
   pixels, the sizes, no shadows and low detail (3D Low) (game/autoNotch.ts AUTO3_FIRST_3D). Its usual order is the 2D
   canvas's: the backdrop, particles, splats, flairs, flags, pieces, glows and banners came before low detail, and in 3D
   most of them change little or nothing, and each cost a measured try (6 s or more at the slow frame rate) before the
   next: low detail came 15th. Off:
   the usual order in 3D too. */
export const AUTO_3D_ORDER = on('AUTO_3D_ORDER', true);
/* PEEK_PER_SEC (hi-refresh): the stair peek's spot (render.ts drawStairPreview) eased a fifth of the way a 60th of a
   second (game/frameEase.ts), not a fifth a frame, which ran 4 times as quick at 240 Hz. Off: a fifth a frame. */
export const PEEK_PER_SEC = on('PEEK_PER_SEC', true);
export const SOFT_NO_BLUR = on('SOFT_NO_BLUR', true);
export const FPS_FLOOR = on('FPS_FLOOR', true);
export const EDGE_FAST = on('EDGE_FAST', true);
export const MOTION_CACHE = on('MOTION_CACHE', true);
export const HIST_POOL = on('HIST_POOL', true);
/* ALLOC_STEP: predictPads keeps one set of the pieces a ball touched, emptied for
   each ball, not a new set a ball a step (game/client.ts padOnce). Those three loops also walk the balls by key and get
   (no [id, ball] pair a ball a step) whatever the switch. Off: a new set each time, as before. */
export const ALLOC_STEP = on('ALLOC_STEP', true);
export const SOFT_DPR1 = on('SOFT_DPR1', true);
export const FLOOR_AHEAD = on('FLOOR_AHEAD', true);
/* BALL_SPRITE: the plain glossy ball's shadow, body and rim are
   one picture made once per color and scale (render.ts ballBase) and drawn with one drawImage, and its rolling bands
   are drawn without a clip to the ball; a ball drawn as paths was a shadow and a body each with a radial gradient, a rim,
   a clip and up to three ellipses, which a canvas drawn in software rasterises ball by ball every frame. Skins, color
   styles and packs' balls are drawn as before. Off: every ball drawn as paths, as before. */
export const BALL_SPRITE = on('BALL_SPRITE', true);
/* START_LIGHT: the map picture's opaque tiles (the
   backdrop cull) read back in idle moments a band at a time, not in one task of 60 to 160 ms at each new map picture;
   the whole backdrop is drawn until they are in, which looks the same. Off: read in the frame, as before. */
export const START_LIGHT = on('START_LIGHT', true);
/* MAP_SPRITES: the map's moving parts as pictures
   where a canvas drawn in software rasterised them as paths every frame: a bumper at rest (lit, it is drawn live), and a
   straight conveyor's belt, ribs and chevrons one picture of a strip a period longer than the tile, drawn cropped at
   its phase (one drawImage, no clip; the motion stays smooth, not stepped). Off: drawn as paths, as before. */
export const MAP_SPRITES = on('MAP_SPRITES', true);
export const LABEL_BAKE = on('LABEL_BAKE', true);
/* REST_PICS (fps-floor-10; a Hangout map near 47 fps without a GPU with 8 balls, contraptions and bands the two parts
   that gained most when stripped): a contraption at rest (a crate, a plank, a trampoline, a seesaw, a door, a stopped
   arm) and an elastic band no ball is in and no twang shakes are drawn from a picture of their box at the frame's scale
   (game/restPic.ts), painted once they have stood still for 2 frames, one drawImage a frame after; a pose that moves
   (more than a thousandth of a tile), a new scale or new colors draw them live again. Glass, droppers, launchers and
   bridges stay live. Off: drawn as paths every frame, as before. */
export const REST_PICS = on('REST_PICS', true);
/* PAINT_BUDGET (fps-floor-11; a game's first seconds without a GPU: 249 ms of map piece pictures painted as each piece and
   phase was first drawn, on top of frames already over 20 ms): a frame paints new pictures of map pieces and balls for
   3 ms at most (render.ts featSprite); a piece whose picture is still missing past that is drawn in place as paths that
   frame, and painted on a later one. Off: every missing picture painted in the frame that first draws it, as before. */
export const PAINT_BUDGET = on('PAINT_BUDGET', true);
export const PU_MEMO = on('PU_MEMO', true);
/* SOUND_EARLY (fps-floor-12; a game's first frame without a GPU held a 128 ms task: the audio context, 18 ms, and the
   rolling grit's nodes, 20 ms, made in it): the audio context is made in an idle moment as the game page opens, once
   the page has had a click or key (game/sound.ts soundEarly), and the grit's 2 s noise buffer in an idle moment after
   the first roll update (silent till then, rollLog as before). Off: both made by the first sound or roll update, as before. */
export const SOUND_EARLY = on('SOUND_EARLY', true);
/* FLOOR_WARM (fps-floor-16; a busy 4v4's first 10 s at CPU 6x without a GPU ran about 33 fps: the floor starts a
   software canvas at 8 steps and reached the level that holds 50 only after several 2 s rounds, and only the size
   steps buy frames there): on a device that needs the floor a game starts further down for game/autoNotch.ts
   FLOOR_WARM_MS of play (a canvas drawn in software through the 60% size; a device with a record of steps
   FLOOR_WARM_STEPS more), and those steps come off one at a time while the frames after it have headroom (58 fps),
   each a try that comes back on if the frames fall under; without headroom, or after a try fell under, the rest stay
   as the floor's own and come off as before. Never saved as the device's level. A GPU
   device with no record starts as before. Off: as before. */
export const FLOOR_WARM = on('FLOOR_WARM', true);
export const FLOOR_AIM = on('FLOOR_AIM', true);
export const GPU_LINE = on('GPU_LINE', true);
