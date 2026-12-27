/* (its rules from styles.css: first-load CSS split) */
import { holdForEditor } from '../lib/autoUpdate';
import './Editor.styles.css';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { BOOST_LIVE } from '../../shared/boostLive';
import { KNOCK_LIVE } from '../../shared/knockLive';
import { AbilitiesSetting } from '../editor/abilitiesSetting';
import { MapPowerupsSetting } from '../editor/mapPowerups';
import { MapPowerupsLine } from '../ui/mapPowerupsLine';
import { MAP_PU_ON } from '../../shared/mapPuLive';
import { minimap2dLive } from '../../shared/minimapLive';
import { minimapByMode } from '../../shared/minimap';
import { chatBubblesByMode } from '../../shared/chatBubbles';
import { MAP_PIN_ON } from '../../shared/mapPinLive';
import { CLEAR_FIRST, fmtClear, type ClearKind, type MapClear } from '../../shared/mapPin';
import { TagPicker } from '../editor/tagPicker';
import { HoverPos, hoverStore, type HoverStore } from '../editor/hoverPos';
import { SETTLE_CELLS, useSettled } from '../editor/settled';
import { changedBox, featNear, patchPicture } from '../editor/bufPatch';
import { CHAR_MAT, CONVEYOR_DIR, LEGEND, LOW_WALL, MAP_SIDE_MAX, MAP_SIDE_MIN, turnsWithR, LINK_TARGETS, WALL_MATS, matOf, takesMat, type WallMat, blankMap, isSolidChar, mirrorHalf, parseMap, validateMap, type MapCell, type MapDef, type ParsedMap } from '../../shared/map';
import { BOXY_LIVE, cleanViewZoom } from '../../shared/boxy';
import { isOpenAir, isStairChar, isStairDownChar, layerKind, layerTiles, stairEnds } from '../../shared/mapLayers';
import { ERASE_SIZES, brushCells, eraseCells, keepEmpty, sameMap, type BrushShape, type EraseKind, type EraseMode, type EraseSize } from '../editor/erase';
import { MODE_LABEL, layerDef, layerLabel, mapCell } from '../../shared/map';
import { addLayer, canAddLayer, deleteLayer, layerList, moveLayer, openLanding, reView, setLayer as setLayerMeta, stairOf, stairState, stairsOn, swapIdx, swapLayer } from '../editor/layerOps';
import { IFloor, LayerBar } from '../editor/layerBar';
import { PHYS, TEAM_RED, TICK_RATE, TIMING } from '../../shared/constants';
import { smoothTiles } from '../../shared/maps/builder';
import { importFiles, importFortunate } from '../lib/classicgame';
import { fortunateId } from '../../shared/fortunate';
import { withGravity, withHints, type ImportHints, type ImportResult } from '../../shared/classicgameImport';
import { api, createPrivateGame } from '../lib/api';
import { navigate } from '../lib/router';
import { clearedBack, handClear } from '../lib/soloSubmit';
import { useMe } from '../lib/me';
/* offline mode: edits made with no connection queue and sync later (lib/offlineDrafts.ts); maps kept offline */
import { isNetworkError, isOnline, noteNoAnswer, useOnline } from '../lib/net';
import { onDraftSynced, queueDraft, queuedDraft } from '../lib/offlineDrafts';
import { offlineMapDef } from '../lib/offlineMaps';
import { COLORS, STAIR_ENDS, drawFeatureIdle, drawStatic, drawStaticDecor, type TileRegion } from '../game/render';
import { WALL_BAND_LIVE } from '../game/wallBand';
import { mapDecorMode, mapDecorOff } from '../game/decor/level';
import { drawLinks } from '../game/linkDraw';
import { Link } from '../ui/bits';
import { MapPreview } from '../ui/MapPreview';
import { IconBot, IconCheck, IconCopy, IconEye, IconGlobe, IconMap, IconPencil, IconPlay, IconPlus, IconSpark, IconTrash, IconUpload, IconX } from '../ui/icons';
import { MapVersions, QualityBadge, QualityBreakdown } from '../ui/MapVersions';
import { MapWeightBadge } from '../ui/mapWeight';
import { mapQualityNow } from '../../shared/mapQuality';
import { editorPanelOff, setEditorFocus, setEditorPanelOff, useEditorFocus, useEditorPanelOff } from '../lib/editorFocus';
import { addPortalExit, autoLinkExit, clipAsMap, clipCells, fillClip, flood, inSel, lineCells, mapSize, outlineCells, ownClip, pairPortals, paint, place, placeFull, rectCells, rectOf, resize, same, selCells, selOf, setPortalExit, symmetry, toggleLink, turnClip, turnEachClip, turnTile, brush, TRAP_AIM, trackStartsAt, turnDir, type Clip, type P, type Rect, type Sym, type Turn } from '../editor/ops';
import { GRAVITY_PIECE_CHARS, cyclePieceOpt } from '../../shared/simData/pieces';
import { GroupInspector, Inspector, describeCell, groupSettable, hasSettings, isEmptyCell, relatedCells, setInspectorLayerNames, type Picking } from '../editor/inspector';
import { PuPick } from '../editor/puPick';
import { STAMPS, TEMPLATES, blankOf, type Stamp } from '../editor/stamps';
import { clearMap, emptyMap, isClear } from '../editor/clearMap';
import { addBorder, changeLines, goneText } from '../editor/rowsCols';
import { CommunityStamps, MyStamps, saveAsStamp, stampPicked, stampPlaced } from '../editor/myStamps';
import { findProblems, type Problem } from '../editor/check';
import * as I from '../editor/icons';
import '../editor/editor.css';
import { mapCredit } from '../lib/mapInfo';
import { AUTHOR_PCT, IMPORTER_PCT } from '../../shared/mapCredit';
import { Collab, inviteUrl, keepOwnKeys, linkKey, newEditCode, newEditKeys, ownKeys, type CollabKeys, type CollabRole, type CollabStatus, type Peer, type Playtest } from '../editor/collab';
import { PlaytestPanel, PlaytestStage } from '../editor/playtest';
import { GameSettingsFields } from '../ui/gameSettings';
import { AdvancedRules } from '../ui/rules';
import { cleanMapGame, mapGameCount, mapGameSettings } from '../../shared/mapGame';
import { getSettings } from '../lib/settings';
import { diffMap, type MapPatch } from '../../shared/mapPatch';
import { holdsCopy, openedCopy as openedCopyOf, type OpenedCopy } from '../editor/openedCopy';
import { rebaseSnapshot } from '../../shared/mapOps';
import { SharePanel } from '../editor/sharePanel';
/* draft links and draft history (shared/draftLinksLive.ts) */
import { DRAFT_LINKS_ON } from '../../shared/draftLinksLive';
import { isLinkToken, type LinkOpen } from '../../shared/draftLinks';
import { LinkBar, type LinkInfo } from '../editor/linkBar';
import { HistoryPanel, useAutoSnap } from '../editor/historyPanel';
import { RoomPanel } from '../editor/roomPanel';
import { UnsavedPanel, type LocalCopy } from '../editor/unsavedPanel';
import { download, tagballsFile } from '../editor/exportMap';
import { MapFiles } from '../ui/mapFiles';
import { Tutorial, markTutorial, openTutorial, useTutorialOn } from '../editor/tutorial';
import { t as te } from '../../i18n/t/editor';
import { edSfx } from '../editor/editorSfx';
import { EditorSoundToggle } from '../editor/sfxToggle';
import { ZoomMenu } from '../editor/zoomMenu';
import { ExportMenu } from '../editor/ExportMenu';
import { BotPlaytest, drawBotPlaytestOverlay, useBotPlaytestOverlay, useBotPlaytestRequest, requestBotPlaytest } from '../editor/botPlaytest';
import { ClassicGameBadge } from '../ui/ClassicGameBadge';
import { editorChatNow, openChatOn, setEditorChat } from '../lib/editorChat';
import type { CollabChatLine } from '../editor/collab';
import { EditorTips } from '../editor/editorTips';
import { carryIn, heldBoxes, moveCarry, type Carry } from '../editor/carry';
import { clearSel, delPreview, deleteSel, fillFloorSel, liftSel } from '../editor/selDelete';
import { SEL_ALL, SEL_DEFAULT, SEL_KINDS, filterCarry, filterSel, filterText, isAll, isGround, selSummary, type SelFilter } from '../editor/selFilter';
import { moreGravityCount } from '../editor/clipMore';
import { moveHeld as moveHeldIn, turnEachSel, turnSel, type TurnCtx, type TurnRun } from '../editor/turnSel';
import { EMPTY_SET, dragDeg, onRing, ringOf, setBox, setSize as turnCount, shownAngle, snapDeg, turnSet, type TurnSet } from '../editor/ringTurn';
import { resolveNode } from '../../shared/cad';
import { itemBounds } from '../../shared/mapArt';
import { Edit3D, Edit3DBar, I3D, ViewSwitch, useEdit3DOn } from '../editor/edit3d';
import { drawPieceReach } from '../editor/pieceReach';
import { PLAY_KEY, PlayHere, clearPlayTrail, drawPlayStart, drawPlayTrail, hasPlayTrail, playTrailOn, setPlayTrailOn, usePlayTrail, type PlayStart } from '../editor/playHere';
import type { LiveHost } from '../editor/liveEdit';
import { isTouch } from '../lib/device';
import { VisibilityBadge, VisibilityPicker } from '../ui/visibility';
import { VISIBILITY_INFO, type MapVisibility } from '../../shared/mapVisibility';
import { IDraw, ShapeIcon, WallPalette, brushAt, brushFill, drawWallOverlay, type WallBrush } from '../editor/wallTools';
/* the four big tools load on first use (editor/toolLoad.ts); their palette parts are editor/toolBits.tsx */
import type { CadTool } from '../editor/cadTool';
/* (the tools' styles stay with the editor, where they were) */
import '../editor/cad.css';
import { loadTool, isBigTool, toolMods, type BigTool } from '../editor/toolLoad';
import { CT_PALETTE, CtIcon, IArt, IDecor, IHints, IObjects, KIND_ORDER, KindIcon, drawCtMap } from '../editor/toolBits';
import type { DecorTool } from '../editor/decorTool';
import type { HintTool } from '../editor/hintTool';
import { hintLayerOf } from '../../shared/mapHints';
import { Foldable, panelsHidden, toggleAllPanels } from '../editor/panelFold';
import { BetaTag } from '../ui/betaTag';
import type { ObjTool } from '../editor/objectTool';
import { ToolRail, type RailGroup } from '../editor/toolRail';
import { CtxMenu, type CtxItem } from '../editor/ctxMenu';
import { describeChange, stepAgo } from '../editor/history';
import { QuickStart, markQuickStart } from '../editor/firstRun';
import { classicIssues, isClassicTile } from '../../shared/classicgameCompat';
import { CLASSIC_TOOLS, classicModeFor, notClassicCount, readClassicMode, stripToClassic, writeClassicMode } from '../editor/classicMode';
import { BOUNCY, cleanBouncy } from '../../shared/map';
import { FAMILY_OF, PAL_SECTIONS, PAL_TABS, PAL_TAB_TIPS, aliasOf, brushFor, foldFamilies, matches, paletteOrder, sectionOfTile, sectionTiles, stepTile } from '../editor/palette';
import type { CtTool } from '../editor/contraptionTool';
import { PIT_TILE, hasPit } from '../../shared/pit';
import { drawPit, drawPitRimLines } from '../game/pitArt';
import { ITrack, TrackPanel, TrackTool, drawTrackOverlay } from '../editor/trackTool';
import { IRace, RacePanel, RaceTool, drawRaceOverlay, raceLineLabel } from '../editor/raceTool';
import { CT } from '../../shared/simData/contraptions';
import { HeightPanel, HeightTool, IHeight, drawHeightOverlay } from '../editor/heightTool';
import { MarkIcon, MarkPanel, MarkTool, drawMarkOverlay } from '../editor/markTool';
import { GoalSettings } from '../editor/goalSettings';
import { ScriptsPanel } from '../editor/scriptsPanel';
import { MAP_SCRIPTS_ON } from '../../shared/mapScriptsLive';
import { GOAL_ON } from '../../shared/goalLive';
import { KEY_TEMPLATES, MODE_TEMPLATES, MODE_TEMPLATE_BY_ID, type ModeTemplate } from '../editor/modeTemplates';
import { MINI_BY_ID, MINI_SHOWN } from '../../shared/minis';
import { MARKS, type MarkKind } from '../../shared/minis/marks';
import type { ArtTool } from '../editor/artTool';
import '../editor/art.css';
import { ArtRenderer } from '../game/mapArt';
import { MAP_ART_ON, type DecorSetting } from '../../shared/mapArt';
import { cycleTrapDir, trapDirStep } from '../editor/trapEdit';
import '../editor/objects.css';
import '../editor/itemPadEdit.css';
import '../editor/ux.css';
import '../editor/polish.css';
import { OBJ, OBJ_OF_TILE, TILE_ANGLE, objCorners, railPoints, resolveObj } from '../../shared/objects';
import { ViewPanel } from '../editor/viewPanel';
import { VIEW_KINDS, guardEdit, isDimmed, isHidden, isLocked, kindOfChar, lockedCell, paletteKind, readView, viewDef, viewIdle, writeView, type ViewState } from '../editor/viewFilters';
import { resolveDrawn } from '../../shared/wallShapes';
import { isWallTile as isWallTileCh, sideAt, setEdgeTrim, tilesToCad, wallArea } from '../editor/shapeOps';
import { matLabel, setMaterial, takesMaterial } from '../editor/matOps';
import { WALL_KIND_NAME, setWallStyle, styleSummary, wallCells, type WallKind } from '../editor/wallSelect';
import { PIECES, normRot } from '../../shared/wallShapes';
import { TimedRunsField } from '../ui/runRecords';
/* several maps at once: drafts per map, map tabs, copy and paste between maps (editor/tabsLive.ts) */
import { EDITOR_TABS_LIVE } from '../editor/tabsLive';
import { DOC_PREFIX, LIVE_BEAT, LIVE_PREFIX, clearLive, docForDraft, dropDoc, editorOf, isDocKey, listDocs, live, migrateLegacy, newDocKey, newTid, readDoc, readSession, setDocMeta, writeDoc, writeLive, writeSession, type LocalDoc, type TabRow } from '../editor/docs';
import { MapTabs } from '../editor/mapTabs';
import { CLIP_MIME, clipFromData, clipJson, clipText } from '../editor/clipText';
import { PAGING_LIVE } from '../../shared/pagingLive';
import { PER } from '../../shared/paging';
import { Pager, usePaged } from '../ui/pager';
import { TITLE_MAX, dupeTitleMsg, freeTitle, titleClash, titleKey } from '../../shared/mapTitles';
import { NominateBox } from '../ui/mapNominate';
import { confirmUi, promptUi } from '../ui/confirmUi';
import { prefetchRoomRs } from '../game/roomRsPrefetch';
/* (the Rust room's module Play here plays on, fetched as the pointer or focus reaches its buttons) */
const preRoomRs = () => prefetchRoomRs('editor');
import { FILL_NAMES, FIRST_DEFAULT, TEMPLATES_MAX, blankFrom, defaultWords, deleteTemplate, fromTemplate, getTemplate, listTemplates, readDefault, renameTemplate, saveTemplate, writeDefault, type Fill, type NewDefault, type TemplateRow } from '../editor/newDefault';

type Tool = 'pointer' | 'paint' | 'line' | 'rect' | 'outline' | 'fill' | 'pick' | 'wire' | 'sign' | 'draw' | 'erase' | 'obj' | 'track' | 'ct' | 'race' | 'art' | 'mark' | 'height' | 'decor' | 'hint';
type Tab = 'map' | 'stamps' | 'check' | 'scripts';
type Modal = null | 'new' | 'mine' | 'help' | 'share' | 'publish' | 'people' | 'delete' | 'playtest' | 'history' | 'room' | 'unsaved';
/* a toast; `link` goes after the text (the published map's page) */
type Msg = { text: string; err?: boolean; link?: { to: string; label: string }; act?: { label: string; run: () => void } };

const DRAFT_KEY = 'tagballs.editorDraft';
/* how long the zoom rests before the map picture is drawn sharp at the new size (ms) */
const ZOOM_REST_MS = 150;
/* (a big map, per section) how long edits pause before the patched pictures are drawn again whole, and how many tiles a
   band of that redraw takes; bands run a few a frame, about 8 ms of drawing each frame */
const SETTLE_DRAW_MS = 300;
const BAND_TILES = 24_000;
/* how often the editor's panels catch up with a paint stroke still going (ms; the canvas shows each cell at once) */
const STROKE_LAG_MS = 100;
const META_KEY = 'tagballs.editorDraftMeta';
const CLIP_KEY = 'tagballs.editorClip';
/* your last copies (newest first), across maps: the Stamps tab lists them to paste again */
const CLIP_HISTORY_KEY = 'tagballs.editorClipHistory';
const CLIP_HISTORY_MAX = 12;
interface ClipEntry { clip: Clip; at: number }
function readClipHistory(): ClipEntry[] {
  try {
    const l = JSON.parse(localStorage.getItem(CLIP_HISTORY_KEY) || '[]');
    return Array.isArray(l) ? l.filter((e) => e && e.clip && Array.isArray(e.clip.tiles)) : [];
  } catch {
    return [];
  }
}
function writeClipHistory(l: ClipEntry[]) {
  try {
    localStorage.setItem(CLIP_HISTORY_KEY, JSON.stringify(l));
  } catch {
    /* full: keep the newest few */
    try {
      localStorage.setItem(CLIP_HISTORY_KEY, JSON.stringify(l.slice(0, 3)));
    } catch {
      /* storage off */
    }
  }
}
const GUEST_KEY = 'tagballs.guestMaps';
function readGuestMaps(): MapDef[] {
  try {
    const l = JSON.parse(localStorage.getItem(GUEST_KEY) || '[]');
    return Array.isArray(l) ? l.filter((d) => d && Array.isArray(d.tiles) && d.tiles.length) : [];
  } catch {
    return [];
  }
}
function stashGuestMap(def: MapDef) {
  try {
    const l = readGuestMaps().filter((d) => JSON.stringify(d.tiles) !== JSON.stringify(def.tiles));
    localStorage.setItem(GUEST_KEY, JSON.stringify([...l, def].slice(-20)));
  } catch {
    /* storage full or off: the current map is still the device copy */
  }
}
const AUTOSAVE_MS = 3000;
/* after a save refused for room (server/mapRoom.ts): autosave tries again this much later */
const ROOM_WAIT_MS = 30_000;

type ToolDef = { id: Tool; name: string; key: string; icon: (p: { size?: number }) => React.ReactElement; hint: string };
const TOOLS: ToolDef[] = ([
  { id: 'pointer', name: 'Pointer', key: 'V', icon: I.IPointer, hint: 'Click to pick, drag to move' },
  { id: 'paint', name: 'Paint', key: 'B', icon: I.IPaint, hint: 'Drag to paint, right-click erases' },
  { id: 'line', name: 'Line', key: 'L', icon: I.ILine, hint: 'Drag a straight line' },
  { id: 'rect', name: 'Box', key: 'U', icon: I.IBox, hint: 'Drag a filled box' },
  { id: 'outline', name: 'Outline', key: 'Shift+U', icon: I.IOutline, hint: 'Drag a box, its border only' },
  { id: 'fill', name: 'Fill', key: 'F', icon: I.IFill, hint: 'Click to fill an area' },
  { id: 'pick', name: 'Eyedropper', key: 'I', icon: I.IPick, hint: 'Click a tile to paint with it' },
  { id: 'wire', name: 'Wire', key: 'W', icon: I.ILink, hint: 'Click a button or portal, then its target' },
  { id: 'erase', name: 'Eraser', key: 'Q', icon: I.IEraser, hint: 'Drag to erase. Shift: a box. Alt: floors too. [ ] size' },
  { id: 'sign', name: 'Sign', key: 'N', icon: I.ISign, hint: 'Click a tile to put up a sign' },
  { id: 'draw', name: 'Draw wall', key: 'D', icon: IDraw, hint: 'Walls of any shape' },
  { id: 'obj', name: 'Free objects', key: 'J', icon: IObjects, hint: 'Pieces anywhere, at any angle' },
  /* the hazards pack (shared/movers.ts): paths that saws, lasers, platforms and moving floors ride */
  { id: 'track', name: 'Track', key: 'T', icon: ITrack, hint: 'A path for hazards to ride' },
  { id: 'ct', name: 'Contraptions', key: 'A', icon: ICtTool, hint: 'Moving walls, gears, doors, crates' },
  /* Race maps (shared/modes.ts): the start and finish line and the checkpoints, in order */
  { id: 'race', name: 'Race course', key: 'Z', icon: IRace, hint: 'Start line, then checkpoints in order' },
  /* mini-game maps (shared/minis/marks.ts): the hill, ball spots, targets and the like, from the palette's Mode pieces */
  { id: 'mark', name: 'Mode pieces', key: '', icon: IModePieces, hint: 'Spots a mini-game reads' },
  /* map art (shared/mapArt.ts, editor/artTool.tsx): looks only, in layers */
  { id: 'art', name: 'Map art', key: 'Shift+B', icon: IArt, hint: 'Looks only: brush, shapes, text' },
  { id: 'decor', name: 'Decor', key: 'Shift+O', icon: IDecor, hint: 'Props behind the play' },
  /* map hints (shared/mapHints.ts, editor/hintTool.tsx): arrows, marks and guide lines that show the way, a look only */
  { id: 'hint', get name() { return te('editor.hints.title'); }, key: 'Shift+K', icon: IHints, get hint() { return te('editor.hints.tip'); } },
  /* smooth terrain (shared/terrain.ts, editor/heightTool.tsx): hills, bowls, halfpipes and banks */
  { id: 'height', name: 'Height', key: 'Shift+H', icon: IHeight, hint: 'Hills, bowls and banks' },
] as ToolDef[]).filter((t) => t.id !== 'art' || MAP_ART_ON);
/* S was the Select tool's key before the Pointer took over boxes: it picks the Pointer too */
/* S was Select's key; K and P were Link buttons and Pair portals, now one Wire tool */
/* the rail's groups (editor/toolRail.tsx): one button each, the rest of the group in its flyout */
const TOOL_GROUPS: RailGroup[] = [
  { id: 'select', name: 'Select', tools: ['pointer', 'pick'] },
  { id: 'paint', name: 'Paint', tools: ['paint', 'line', 'rect', 'outline', 'fill'] },
  { id: 'erase', name: 'Eraser', tools: ['erase'] },
  { id: 'walls', name: 'Draw wall', tools: ['draw'] },
  { id: 'height', name: 'Height', tools: ['height'] },
  ...(MAP_ART_ON ? [{ id: 'art', name: 'Map art', tools: ['art'] as Tool[] }] : []),
  { id: 'decor', name: 'Decor', tools: ['decor', 'hint'] },
  { id: 'place', name: 'Place', tools: ['obj', 'ct', 'track', 'sign', 'race', 'mark'] },
  { id: 'wire', name: 'Wire', tools: ['wire'] },
];
/* what each tool does, for its hover tip on the rail and in its flyout (editor/toolRail.tsx) */
const TOOL_TIPS: Partial<Record<Tool, string>> = {
  pointer: 'Pointer: picks anything on the map (tiles, objects, contraptions, mode pieces, tracks, drawn walls, art) to change it; drag to move it. Click again for what\'s under it. A box from empty floor carries everything inside',
  paint: 'Paint: paints the chosen piece where you drag; right-click erases',
  line: 'Line: paints a straight line of the chosen piece',
  rect: 'Box: paints a filled box of the chosen piece',
  outline: 'Outline: paints the border of a box of the chosen piece',
  fill: 'Fill: fills the connected area of matching tiles with the chosen piece, like a paint bucket',
  pick: 'Eyedropper: click a tile on the map to paint with that piece',
  wire: 'Wire: links a button to what it works (a gate, bomb, laser) or a portal to its exit. Click one end, then the other.',
  erase: 'Eraser: clears what is under it and leaves the floor (never adds any): tiles, pieces, signs, wires, drawn walls and objects. Hold Alt to erase floors too',
  sign: 'Sign: puts up a sign with your words on a tile, for players to read',
  draw: 'Draw wall: walls of any shape, off the grid: curves, circles, stars and text',
  obj: 'Free objects: bumpers, boosts and more, placed anywhere at any angle, not stuck to the grid',
  track: 'Track: a path for saws, lasers, platforms and moving floors to ride along',
  ct: 'Contraptions: moving parts such as spinning bars, gears, doors and crates',
  race: 'Race course: the start line, then the checkpoints racers must pass in order',
  mark: 'Mode pieces: spots a mini-game reads, like the hill, ball spots or targets',
  art: 'Map art: brush, shapes and text for looks only; balls roll right over it',
  decor: 'Decor: lamps, trees, signs and more behind the play; balls roll right past them',
  get hint() { return te('editor.hints.tip'); },
  height: 'Height: smooth hills, bowls, halfpipes and banks; balls roll down slopes and can catch air. Top-down maps only.',
};
type PaintTool = 'paint' | 'line' | 'rect' | 'outline' | 'fill';
const PAINT_TOOLS: readonly PaintTool[] = ['paint', 'line', 'rect', 'outline', 'fill'];
const isPaintTool = (t: Tool): t is PaintTool => (PAINT_TOOLS as readonly string[]).includes(t);
const PAINT_SIZES = [1, 2, 3] as const;
type PaintSize = (typeof PAINT_SIZES)[number];
const PAINTER: Record<PaintTool, { name: string; key: string; tip: string; icon: (p: { size?: number }) => React.ReactElement }> = {
  paint: { name: 'Draw', key: 'B', tip: 'drag to paint', icon: I.IPaint },
  line: { name: 'Line', key: 'L', tip: 'a straight line', icon: I.ILine },
  rect: { name: 'Box', key: 'U', tip: 'drag a filled box', icon: I.IBox },
  outline: { name: 'Outline', key: 'Shift+U', tip: 'drag a box, its border only', icon: I.IOutline },
  fill: { name: 'Fill', key: 'F', tip: 'click to fill an area', icon: I.IFill },
};
const PAINTER_KEY = 'tb.editor.painter';
/* pieces placed one at a time (Draw, one tile): flags, the rally ball and egg, spawns, portals and their exits,
   checkpoints, and buttons and switches (they get wired) */
const ONE_AT_A_TIME: ReadonlySet<string> = new Set([...'RBYQerbpPcx¡¿©']);
/* the cells a Line, Box or Outline from a to b covers */
const formCells = (f: 'line' | 'rect' | 'outline', a: P, b: P): P[] => (f === 'line' ? lineCells(a, b) : f === 'rect' ? rectCells(rectOf(a, b)) : outlineCells(rectOf(a, b)));
/* the palette's tabs: its sections, and Decor (editor/decorTool.tsx DecorPalette) */
const PAL_TABS_ED = [...PAL_TABS, 'Decor'];
const PAL_TAB_TIPS_ED: Record<string, string> = { ...PAL_TAB_TIPS, Decor: 'Decor: props behind the play, drawn in your pack' };
const TOOL_BY_KEY: Record<string, Tool> = { ...Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.id])), s: 'pointer', k: 'wire', p: 'wire' };
/* tools with no tile of their own: picking a tile from these switches to Paint */
type MenuName = 'File' | 'Edit' | 'View' | 'Play' | 'Share' | 'Help';
const MENUS: MenuName[] = ['File', 'Edit', 'View', 'Play', 'Share', 'Help'];
/* the side panel's tabs */
const PANEL_TAB_TIPS: Record<string, string> = {
  map: 'mode, gravity, rules, tags, game settings and size',
  stamps: 'ready-made pieces and your copies, to place on the map',
  check: 'problems that stop the map working, hints, its quality score and a bot playtest',
  scripts: 'code that reacts to what happens in a game and works the map\'s pieces: gates, bombs, powerups, messages',
};
/* the side panel's tabs: names and icons */
const TAB_NAMES: Record<Tab, string> = { map: 'Map', stamps: 'Stamps', check: 'Check', scripts: 'Scripts' };
const TAB_ICONS: Record<Tab, (p: { size?: number }) => React.ReactElement> = { map: IconMap, stamps: I.IStamp, check: I.ICheckCircle, scripts: I.ICode };
/* a mode's name, for the default's words */
const modeWord = (m: string) => MODE_LABEL[m as MapDef['mode']] ?? m;
/* the New dialog's tabs */
const NEW_TAB_TIPS: Record<string, string> = {
  blank: 'Blank: an empty map of the size and mode you pick, no walls',
  template: 'Templates: a ready map to start from, for each mode and mini-game',
  import: 'Import: a map from Fortunate Maps, its PNG and JSON files, or a TagBalls file',
};
const MENU_TIPS: Record<MenuName, string> = {
  File: 'File: new map, your maps, import, save, draft history and export',
  Edit: 'Edit: undo, cut, copy, paste, select and round corners',
  View: 'View: grid, panels, view filters, the last run path and zoom',
  Play: 'Play: try the map yourself, test it with bots or people, and check it',
  Share: 'Share: invite people to edit with you, or copy a link to the map',
  Help: 'Help: the tutorial, keyboard shortcuts and how floors work',
};
const PICKER_TOOLS = new Set<Tool>(['draw', 'obj', 'ct', 'track', 'race', 'mark', 'art', 'height']);
const NO_BRUSH = new Set<Tool>(['pointer', 'wire', 'pick', 'sign', 'erase', 'draw', 'obj', 'track', 'ct', 'race', 'art', 'mark', 'height']);
/* File › Open in new window */
function INewWin({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 2h4v4M12 2 7 7" /><path d="M10.5 8.5v3a.5.5 0 0 1-.5.5H2.5a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5h3" />
    </svg>
  );
}
/* the Mode pieces tool's icon: a ring with a spot in it */
function IModePieces({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
      <circle cx="12" cy="12" r="8.5" strokeDasharray="3 2.4" />
      <circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/* the Templates tab's first view: the three key games as big cards with their art, then More modes */
function KeyTemplates({ onPick, onMore }: { onPick: (t: ModeTemplate) => void; onMore: () => void }) {
  return (
    <div className="tbe-keytpl" data-testid="key-templates">
      {KEY_TEMPLATES.map((t) => (
        <button key={t.id} type="button" className="tbe-keytpl-card" data-template={t.id} onClick={() => onPick(t)}>
          {t.art && <img src={t.art} alt="" width={320} height={180} loading="lazy" decoding="async" />}
          <b>{t.name}</b>
          <span className="muted small">{t.hint}</span>
        </button>
      ))}
      <button type="button" className="tbe-keytpl-card more" data-testid="templates-more" onClick={onMore}>
        <span className="tbe-keytpl-more" aria-hidden><IconPlus size={28} /></span>
        <b>More modes</b>
        <span className="muted small">Frisbee, Rally, Race and {MODE_TEMPLATES.filter((t) => t.group === 'Mini-games').length} mini-games.</span>
      </button>
    </div>
  );
}

/* a starter in the New map dialog's Templates tab */
function TemplateCard({ t, onPick, onDefault, isDefault }: { t: { id: string; name: string; hint: string; make: () => MapDef }; onPick: () => void; onDefault?: () => void; isDefault?: boolean }) {
  const d = useMemo(() => t.make(), [t]);
  return (
    <div className="tbe-template-box">
      <button className="tbe-template" data-template={t.id} onClick={onPick}>
        <MapPreview def={d} maxW={220} maxH={120} />
        <b>{t.name}</b>
        <span className="muted small">{t.hint}</span>
      </button>
      {onDefault && (isDefault ? <span className="tbe-template-def on" data-testid={`default-on-${t.id}`}>Your default</span> : <button type="button" className="tbe-template-def" data-testid={`default-${t.id}`} data-tip={`Use as my default: the + in the tabs makes ${t.name} at once`} onClick={onDefault}>Use as my default</button>)}
    </div>
  );
}
/* the New map window's Your templates (editor/newDefault.ts): start from one, rename, delete, make it your default */
function MyTemplateRow({ list, isDefault, onPick, onDefault, onRename, onDelete }: { list: TemplateRow[] | null; isDefault: (id: string) => boolean; onPick: (t: TemplateRow) => void; onDefault: (t: TemplateRow) => void; onRename: (t: TemplateRow) => void; onDelete: (t: TemplateRow) => void }) {
  return (
    <section className="tbe-mytemplates" data-testid="my-templates">
      <h3 className="tbe-template-head">Your templates{list && list.length > 0 && <span className="muted small"> {list.length} of {TEMPLATES_MAX}</span>}</h3>
      {list === null ? <p className="muted small">Loading…</p> : !list.length ? (
        <p className="muted small" data-testid="my-templates-none">None yet. File › Save as template… keeps the open map as one.</p>
      ) : (
        <div className="tbe-mytemplate-list">
          {list.map((t) => (
            <div key={t.id} className="tbe-mytemplate" data-testid="my-template">
              <button type="button" className="tbe-mytemplate-open" data-tip={`Start a new map from ${t.name}`} onClick={() => onPick(t)}>
                <b>{t.name}</b>
                <span className="muted small">{t.w}×{t.h} · {modeWord(t.mode)}</span>
              </button>
              <div className="tbe-mytemplate-acts">
                {isDefault(t.id) ? <span className="tbe-template-def on">Your default</span> : <button type="button" className="tbe-template-def" data-testid="my-template-default" data-tip={`Use as my default: the + in the tabs makes ${t.name} at once`} onClick={() => onDefault(t)}>Use as my default</button>}
                <button type="button" className="tbe-ibtn" aria-label={`Rename ${t.name}`} data-tip="Rename" onClick={() => onRename(t)}><IconPencil size={14} /></button>
                <button type="button" className="tbe-ibtn" aria-label={`Delete ${t.name}`} data-tip="Delete this template" onClick={() => onDelete(t)}><IconTrash size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* the New map dialog's Templates tab, 24 a page (a dialog: no page in the URL); each page names the group it starts in */
type TemplateItem = { id: string; name: string; hint: string; group: string; make: () => MapDef };
function TemplateGrid({ items, onPick, onDefault, isDefault }: { items: TemplateItem[]; onPick: (t: TemplateItem) => void; onDefault?: (t: TemplateItem) => void; isDefault?: (id: string) => boolean }) {
  const paged = usePaged(items, PER.cards, { param: false });
  return (
    <>
      <div className="tbe-templates">
        {paged.shown.map((t, i, all) => {
          const card = <TemplateCard key={t.id} t={t} onPick={() => onPick(t)} onDefault={onDefault && (() => onDefault(t))} isDefault={isDefault?.(t.id)} />;
          const head = (i === 0 || all[i - 1].group !== t.group) && t.group !== 'Maps' ? <h3 key={`h-${t.group}`} className="tbe-template-head">{t.group}</h3> : null;
          return head ? [head, card] : card;
        })}
      </div>
      <Pager info={paged.info} onPage={paged.setPage} label="Template pages" className="tight" testId="template-pager" />
    </>
  );
}

/* the Contraptions tool's icon: a bar turning on a pin */
function ICtTool({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d="M5 16.5 19 7.5" strokeWidth="3" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
      <path d="M4.5 9A8.5 8.5 0 0 1 9 4.6M19.5 15A8.5 8.5 0 0 1 15 19.4" strokeWidth="1.4" />
    </svg>
  );
}
/* zoom limits, in CSS px per tile (24 = 100%) */
const MAX_S = 96;
/* tile characters you can type to pick them: letters are tool keys, [ and ] cycle tiles */
/* (Space pans the view, so empty space is picked from the palette) */
/* ([ ] step through the tiles and { } through the tabs, so those stairs are picked from the palette) */
/* (memo: the editor draws itself again on every edit and tool change; these only when their own props change) */
const WallPaletteM = memo(WallPalette);
const QualityBadgeM = memo(QualityBadge);
const QualityBreakdownM = memo(QualityBreakdown);
/* a handler that keeps one identity across renders and runs the newest render's version (for memo'd children) */
function useLatest<A extends unknown[], R>(f: (...a: A) => R): (...a: A) => R {
  const r = useRef(f);
  r.current = f;
  return useCallback((...a: A) => r.current(...a), []);
}
const TYPED_TILES = new Set(Object.keys(LEGEND).filter((c) => !/[a-z]/i.test(c) && c !== '[' && c !== ']' && c !== '{' && c !== '}' && c !== ' '));
/* LEGEND's tiles by group, as the pieces list sorts them: number keys come first in an object, so the conveyors are put
   after ice and mud, → ← ↑ ↓ then the diagonals */
const TILE_GROUPS: Record<string, string[]> = (() => {
  const out: Record<string, string[]> = {};
  for (const [ch, info] of Object.entries(LEGEND)) (out[info.group] ??= []).push(ch);
  const BELT = '6482fyla';
  for (const chars of Object.values(out)) chars.sort((a, b) => (CONVEYOR_DIR[a] ? 1 + BELT.indexOf(a) : 0) - (CONVEYOR_DIR[b] ? 1 + BELT.indexOf(b) : 0));
  return out;
})();
/* every tile in the pieces list's order (its All tab): [ and ] step through it in the mode's own list (palette.ts stepTile) */
const TILE_ORDER = paletteOrder(TILE_GROUPS);
const SYM_NEXT: Record<Sym, Sym> = { none: 'mirror', mirror: 'rotate', rotate: 'none' };
const SYM_LABEL: Record<Sym, string> = { none: 'No symmetry', mirror: 'Mirror left and right', rotate: 'Turned (rotate 180°)' };

/* sel: the selection before the clip started floating, which cancel and undo bring back */
/* masked: the clip came from picked cells (not a whole box), so the selection after it is those cells again */
/* dropped: where a kept stamp (Shift) went down last, so a click there without moving picks it instead of stamping again */
/* carry: a moved box's free objects, contraptions, mode pieces, tracks, race lines, drawn walls and art, moved in place with it
   (editor/carry.ts) from where the box was (from) */
interface Float { kind: 'paste' | 'move'; orig: MapDef; base: MapDef; clip: Clip; x: number; y: number; grab: P; sel: Rect | null; masked?: boolean; dropped?: P; carry?: Carry; from?: P }
interface Hist { def: MapDef; sel: Rect | null; shift?: P; at?: number }
/* what a Pointer click picks (Editor.tsx pickStack), and the tools it hands pieces to */
type PtrPick = { k: 'obj'; id: string } | { k: 'ct'; id: string } | { k: 'race'; i: number } | { k: 'track'; id: string } | { k: 'mark'; i: number } | { k: 'draw'; i: number } | { k: 'art'; layer: string; i: number } | { k: 'tile'; x: number; y: number };
const DELEGATE_TOOLS = new Set<string>(['obj', 'ct', 'track', 'race', 'mark', 'draw', 'art']);
/* Scroll on the map (View > Scroll): auto guesses a trackpad (pans, two fingers) from a mouse wheel (zooms); a pinch,
   which browsers send as a wheel with Ctrl, always zooms. Remembered on this device. */
type ScrollMode = 'auto' | 'pan' | 'zoom';
const SCROLL_KEY = 'tb.editor.scroll';
const readScroll = (): ScrollMode => {
  try { const v = localStorage.getItem(SCROLL_KEY); return v === 'pan' || v === 'zoom' ? v : 'auto'; } catch { return 'auto'; }
};
/* a trackpad's two-finger scroll: pixel deltas (not lines or pages), small, often sideways; a mouse wheel sends lines,
   or big steps straight up and down (legacy wheelDelta in whole notches of 120) */
function looksLikeTrackpad(e: WheelEvent): boolean {
  if (e.deltaMode !== 0) return false;
  if (e.deltaX !== 0) return true;
  const wd = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  if (wd && Math.abs(wd) >= 120 && Math.abs(wd) % 120 === 0) return false;
  return Math.abs(e.deltaY) < 50;
}
/* the tools whose own Ctrl or Cmd presses stay theirs (no Ctrl + drag pan there) */
const OWN_CTRL_TOOLS: ReadonlySet<string> = new Set(['draw', 'art', 'obj', 'ct', 'track', 'height', 'race', 'mark']);
/* the map's edges a press is on (resize handles), and how much each side grows */
type Edges = { l: boolean; r: boolean; t: boolean; b: boolean };
type Grow = { top: number; right: number; bottom: number; left: number };
/* the tools a map edge resizes with (the drawing and placing tools keep every press near the edge for themselves) */
const EDGE_TOOLS: ReadonlySet<string> = new Set(['pointer', 'paint', 'line', 'rect', 'outline', 'fill', 'erase', 'wire', 'sign', 'pick']);
const edgeCursor = (e: Edges) => ((e.l && e.t) || (e.r && e.b) ? 'nwse' : (e.r && e.t) || (e.l && e.b) ? 'nesw' : e.l || e.r ? 'ew' : 'ns');
/* what a resize cuts off: the cells outside the new size holding more than floor, empty space or plain wall (on any
   layer), and the free objects and contraptions left outside, at their cells */
function cutBy(d: MapDef, r: Grow): P[] {
  const { w, h } = mapSize(d), x0 = -r.left, y0 = -r.top, x1 = w + r.right, y1 = h + r.bottom;
  const out = (x: number, y: number) => x < x0 || y < y0 || x >= x1 || y >= y1;
  const seen = new Map<string, P>();
  for (const grid of [d.tiles, ...(d.layers ?? []).map((l) => l.tiles)]) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = grid[y]?.[x];
      if (c !== undefined && c !== '.' && c !== ' ' && c !== '#' && out(x, y)) seen.set(`${x},${y}`, [x, y]);
    }
  }
  for (const o of [...(d.objects ?? []), ...(d.contraptions ?? [])]) {
    const x = Math.floor(o.x), y = Math.floor(o.y);
    if (out(x, y)) seen.set(`${x},${y}`, [x, y]);
  }
  return [...seen.values()];
}
/* what a Paint, Line or Box click on a piece picks (else it paints) */
const PAINT_PICKS = new Set<string>(['tile', 'obj', 'ct', 'mark']);
type Action =
  /* (base: the map before the stroke, n: Draw's brush size; Esc puts base back) */
  | { k: 'paint'; group: string; last: P; ch: string; cells: P[]; base: MapDef; n: number; erase?: boolean }
  | { k: 'shape'; base: MapDef; start: P; form: 'line' | 'rect' | 'outline'; ch: string; end?: P; erase?: boolean }
  | { k: 'quick' }
  /* the Eraser: a stroke (cells already erased in it), or a box (Shift-drag) shown live from base */
  | { k: 'erase'; group: string; last: P; done: Set<string>; base: MapDef; all?: boolean }
  /* the Eraser pressed with Alt: the eyedropper if let go where it was pressed, else an erase with floors too (Shift: a box) */
  | { k: 'erasealt'; base: MapDef; start: P; box: boolean }
  /* (form: the painter's Line, Box or Outline, or a box with Shift) */
  | { k: 'erasebox'; base: MapDef; start: P; end: P; form: 'line' | 'rect' | 'outline'; all?: boolean }
  /* the 3D view's turn ring dragged (editor/ringTurn.ts): from where it was pressed, the angle so far */
  | { k: 'ring'; base: MapDef; set: TurnSet; ring: { x: number; y: number; r: number }; from: [number, number]; deg: number }
  | { k: 'marquee'; start: P; moved: boolean; base?: Rect | null }
  /* (auto: the selection painting made, dragged with a painter; it stays the one a press drags) */
  | { k: 'move'; moved: boolean; click?: P; auto?: boolean }
  /* the Pointer pressed on a cell: a click picks it, a drag moves it or (from empty space or with Shift) draws a box */
  | { k: 'press'; start: P; shift: boolean; base: Rect | null }
  | { k: 'pan'; sx: number; sy: number; vx: number; vy: number }
  /* Ctrl or Cmd pressed on the map: a drag pans, a click without moving is the Ctrl or Cmd click it always was (done on
     release, from e) */
  | { k: 'modpend'; sx: number; sy: number; vx: number; vy: number; e: React.PointerEvent }
  /* a map edge (or corner) dragged: r, how many tiles each side grows (less than 0: shrinks); cut, what that cuts off */
  | { k: 'resize'; ed: Edges; sx: number; sy: number; r: Grow; cut: P[]; told?: boolean }
  | { k: 'mini'; ox: number; oy: number; x0: number; y0: number }
  /* Paint, Line or Box pressed on a piece already there: let go without dragging picks it (top: what the Pointer would
     pick), a drag paints from that cell */
  | { k: 'pend'; t: 'paint' | 'line' | 'rect' | 'outline'; p: P; sx: number; sy: number; top: PtrPick; w?: [number, number] }
  /* the Pointer pressed again on the same spot: let go there picks the next thing stacked, a drag moves the picked one */
  | { k: 'cyc'; sx: number; sy: number; w: [number, number]; e: React.PointerEvent; next: number };
interface DraftRow { id: string; name: string; updated: number; w: number; h: number; mode: string; published: string | null }
interface MineList { drafts: DraftRow[]; maps: { id: string; name: string; updated: number; w: number; h: number; mode: string; visibility?: MapVisibility; archived?: boolean }[] }
interface Viewing { id: string; name: string; author: string }

/* base: the open draft's `updated` on the server when this device last had its copy; okey: its offline queue key
   when it was started offline (lib/offlineDrafts.ts) */
function readLocal(): { def: MapDef | null; draftId: string | null; synced: boolean; base: number | null; okey: string | null } {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const meta = JSON.parse(localStorage.getItem(META_KEY) || '{}');
    const def = raw ? (JSON.parse(raw) as MapDef) : null;
    return { def: def && Array.isArray(def.tiles) && def.tiles.length ? def : null, draftId: typeof meta.draftId === 'string' ? meta.draftId : null, synced: meta.synced !== false, base: typeof meta.base === 'number' ? meta.base : null, okey: typeof meta.okey === 'string' ? meta.okey : null };
  } catch {
    return { def: null, draftId: null, synced: true, base: null, okey: null };
  }
}
/* Several maps at once (editor/docs.ts): the map this browser tab opens first and its device copy. ?d=<key> is a
   map on this device, ?draft=<id> its device copy when there is one; with neither (and no other map in the URL) the
   one an older editor kept (moved into a document now), else the one this tab showed last, else the newest map no
   other tab is editing. key: its document (null: a new one). */
type Initial = ReturnType<typeof readLocal> & { key: string | null; missing?: boolean };
function readInitial(): Initial {
  if (!EDITOR_TABS_LIVE) return { ...readLocal(), key: null };
  const none = { def: null, draftId: null, synced: true, base: null, okey: null };
  const legacy = migrateLegacy();
  const q = new URLSearchParams(location.search);
  const d = q.get('d'), draft = q.get('draft');
  let k: string | null = null;
  if (d) {
    if (!isDocKey(d) || !readDoc(d)) return { ...none, key: null, missing: true };
    k = d;
  } else if (draft) k = docForDraft(draft);
  else if (['map', 'from', 'collab', 'admin', 'template', 'import'].some((x) => q.has(x))) k = null;
  else if (legacy) k = legacy;
  else {
    const s = readSession();
    const t = s.tabs.find((x) => x.tid === s.active);
    const taken = new Set(live().filter((e) => e.edit).map((e) => e.k));
    k = (t?.k && readDoc(t.k) ? t.k : null) ?? listDocs().find((r) => !taken.has(r.k))?.k ?? null;
  }
  const doc = k ? readDoc(k) : null;
  if (!doc) return { ...none, key: null };
  return { def: doc.def, draftId: doc.draftId, synced: doc.synced, base: doc.base, okey: doc.okey, key: k };
}
/* a map tab's state while another is shown (Editor.tsx switchTab): its map, history, save state and view */
interface TabMem {
  canon: MapDef; undo: Hist[]; redo: Hist[]; draftId: string | null; base: number | null; okey: string | null; dirty: boolean;
  viewing: Viewing | null; admin: { id: string; builtin: boolean; edited: boolean } | null; layer: number; sel: Rect | null;
  view: { s: number; x: number; y: number }; key: string; url: string; at: number; live: boolean;
  save: { state: 'idle' | 'saving' | 'saved' | 'error' | 'offline'; at?: number; err?: string };
}
function readClip(): Clip | null {
  try {
    const c = JSON.parse(localStorage.getItem(CLIP_KEY) || 'null');
    return c && Array.isArray(c.tiles) ? (c as Clip) : null;
  } catch {
    return null;
  }
}
const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};
/* the Pointer's hover label; plain floor, background and wall need none */
/* a tile's name as the palette shows it: the gates' long names up to the semicolon ("Gate: off"), the rest whole */
const shortName = (ch: string) => (LEGEND[ch]?.name ?? 'Wall').split(';')[0];
/* switching a piece before placing it: its family's next member (editor/palette.ts). Walls (a material) don't switch,
   nor do pieces that point somewhere (R turns those) unless `any` (the palette's own tile clicked again). */
const memberStep = (ch: string, step: 1 | -1, any = false) => {
  const f = FAMILY_OF[ch];
  if (!f || f.id === 'wall' || (!any && turnsWithR(ch))) return ch;
  const i = f.members.findIndex(([c]) => c === ch);
  return f.members[(i + step + f.members.length) % f.members.length][0];
};
const isRemix = (def: MapDef) => !!def.source?.from.startsWith('Remix of');
const typingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  /* (a checkbox, a slider or a colour well isn't typing: the editor's keys still work after you click one) */
  if (el?.tagName === 'INPUT' && /^(checkbox|radio|range|color|button|submit|reset)$/.test((el as HTMLInputElement).type)) return false;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

export default function Editor() {
  const me = useMe();
  /* a newer build never loads by itself while the editor is open (lib/autoUpdate.ts; the next page change loads it) */
  useEffect(() => holdForEditor(), []);
  const initialBox = useRef<Initial | null>(null);
  initialBox.current ??= readInitial();
  const initial = initialBox as React.MutableRefObject<Initial>;

  /* ---------- the map and its history ---------- */
  const [defState, setDefState] = useState<MapDef>(() => initial.current.def ?? blankMap(36, 22));
  const defRef = useRef(defState);
  /* A paint or erase stroke: each cell's change goes to defRef and the canvas at once, and the rest of the editor (its
     panels, checks, saving) catches up every STROKE_LAG_MS and when the stroke ends, instead of drawing the whole page
     again for every cell. While it's behind, a render (anything else changing) uses the newest map. */
  const strokeLag = useRef(0);
  const def = strokeLag.current ? defRef.current : defState;
  /* Multi-layer maps (editor/layerOps.ts): the layer being edited. `def` is the map as that layer sees it (the active
     layer in the ground's place), so every tool works on def.tiles; canonNow() / `canon` is the map itself, which is
     what's saved, shared, checked and played. On the ground (and on every map with one layer) they're the same. */
  const [layer, setLayerState] = useState(0);
  const layerRef = useRef(0);
  const canonNow = () => swapLayer(defRef.current, layerRef.current);
  const setDef = (d: MapDef, lag = false) => {
    /* a view whose layer is gone (an undo past adding it, a remote delete) is the map itself: back on the ground */
    if (layerRef.current && !d.layers?.[layerRef.current - 1]) {
      layerRef.current = 0;
      setLayerState(0);
      lag = false;
    }
    defRef.current = d;
    if (lag) {
      /* (the canvas draws from parsedRef: parsed here, and the render that catches up finds it parsed) */
      parsedRef.current = parseView(d, vfRef.current);
      requestDraw();
      strokeLag.current ||= window.setTimeout(catchUp, STROKE_LAG_MS);
      return;
    }
    if (strokeLag.current) {
      clearTimeout(strokeLag.current);
      strokeLag.current = 0;
    }
    setDefState(d);
  };
  /* the editor catches up with a stroke's cells */
  const catchUp = () => {
    if (!strokeLag.current) return;
    clearTimeout(strokeLag.current);
    strokeLag.current = 0;
    setDefState(defRef.current);
    bump();
  };
  /* a cell of a paint or erase stroke (or a wall brush drag) on a one-layer map in 2D, not editing together: lags */
  const strokeLags = () => {
    const a = action.current;
    return (a?.k === 'paint' || a?.k === 'erase' || !!wbDrag.current) && !layerArtRef.current && !ed3.current?.active && !collab.current;
  };
  /* the map itself (not the view) in as the view of the active layer */
  const setCanon = (c: MapDef) => {
    const l = layerRef.current && c.layers?.[layerRef.current - 1] ? layerRef.current : 0;
    if (l !== layerRef.current) {
      layerRef.current = l;
      setLayerState(l);
    }
    defRef.current = swapLayer(c, l);
    setDefState(defRef.current);
  };
  /* History is local only (never sent to the session). Each step keeps the map plus the selection box that went
     with it, and `shift`: how many tiles the step moved the map's content (adding rows or columns on the top or
     left), so undo and redo keep the map where it was on screen. */
  const undoStack = useRef<Hist[]>([]);
  const redoStack = useRef<Hist[]>([]);
  const groupRef = useRef<string | null>(null);
  const dirty = useRef(!initial.current.synced);
  /* a Clear map not yet followed by an edit: neither the device copy nor the account copy is overwritten with it */
  const holdSave = useRef(false);
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  /* (history keeps the map itself, so it holds across a change of layer) */
  const pushUndo = (prev: MapDef, sel: Rect | null = selRef.current, shift?: P) => {
    undoStack.current.push({ def: swapLayer(prev, layerRef.current), sel, shift, at: Date.now() });
    if (undoStack.current.length > 500) undoStack.current.shift();
    redoStack.current = [];
  };
  /* the View panel's editing filters (editor/viewFilters.ts): hidden, locked and solo'd kinds, remembered here */
  const [vf, setVfState] = useState<ViewState>(readView);
  const vfRef = useRef(vf);
  vfRef.current = vf;
  const setVf = (v: ViewState) => { vfRef.current = v; setVfState(v); writeView(v); };
  /* A change you can undo. Changes with the same group (one paint stroke, typing the name) undo together. Locked kinds
     (the View panel) stay as they were. */
  const commit = (next0: MapDef, group?: string, shift?: P) => {
    const prev = defRef.current;
    const next = guardEdit(vfRef.current, prev, next0);
    if (next === prev) return;
    if (shift) addShift(shift[0], shift[1]);
    if (!group || group !== groupRef.current) pushUndo(prev, selRef.current, shift);
    groupRef.current = group ?? null;
    dirty.current = true;
    holdSave.current = false;
    const lag = !shift && strokeLags();
    setDef(next, lag);
    if (!lag) bump();
  };
  /* A change built up in previews (a box, a move): undo goes back to `base`, with the selection it had then. */
  const commitFrom = (base: MapDef, next0: MapDef, sel: Rect | null = selRef.current) => {
    groupRef.current = null;
    const next = guardEdit(vfRef.current, base, next0);
    if (next === base) return setDef(base);
    pushUndo(base, sel);
    dirty.current = true;
    holdSave.current = false;
    setDef(next);
    bump();
  };

  /* ---------- editing together (editor/collab.ts): the session, who's in it, and the copy the server has ---------- */
  const collab = useRef<Collab | null>(null);
  const synced = useRef<MapDef | null>(null);
  const [peers, setPeers] = useState<Peer[]>([]);
  const peersRef = useRef<Peer[]>([]);
  const [collabStatus, setCollabStatus] = useState<CollabStatus | null>(null);
  const [collabCode, setCollabCode] = useState<string | null>(null);
  const [collabChat, setCollabChat] = useState<CollabChatLine[]>([]);
  const chatOn = !!collabCode && collabStatus !== 'ended';
  useEffect(() => {
    setEditorChat(chatOn ? { lines: collabChat, you: collab.current?.you ?? 0, say: (t) => collab.current?.say(t) ?? false } : null);
  }, [chatOn, collabChat]);
  useEffect(() => () => setEditorChat(null), []);
  WALL_BAND_LIVE.on = false;
  useEffect(() => () => void (WALL_BAND_LIVE.on = true), []);
  /* Enter opens the chat, on the session's channel while there is one, when no field of the editor has the keys */
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))) return;
      if (document.querySelector('[role=dialog]:not(.pw-pop-panel)')) return;
      e.preventDefault();
      openChatOn(editorChatNow() ? { kind: 'editor' } : null);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  /* a shared draft's session (mapShares.ts): its id, your role there, and when the session last saved it */
  const [collabDoc, setCollabDoc] = useState<string | null>(null);
  const [collabRole, setCollabRole] = useState<CollabRole | null>(null);
  /* in a shared draft by its View and test or Edit link only, not on its People (editor/linkBar.tsx) */
  const [linkInfo, setLinkInfo] = useState<LinkInfo | null>(null);
  const [pt, setPt] = useState<Playtest | null>(null);
  const [ptHere, setPtHere] = useState(false);
  const [ptKeys, setPtKeys] = useState<CollabKeys | null>(null);
  const [ptKeep, setPtKeep] = useState(false);
  const [ptBusy, setPtBusy] = useState(false);
  const ptAsked = useRef(false);
  const [docSaved, setDocSaved] = useState(0);
  /* how far a resize moved the content since the last op went out, sent with it (shared/mapOps.ts) */
  const shiftOut = useRef<P | null>(null);
  const addShift = (dx: number, dy: number) => {
    const s0 = shiftOut.current ?? [0, 0];
    shiftOut.current = [s0[0] + dx, s0[1] + dy];
  };
  const [adminEdit, setAdminEdit] = useState<{ id: string; builtin: boolean; edited: boolean } | null>(null);
  /* an optional note kept with the saved version (map page, Versions) */
  const [saveNote, setSaveNote] = useState('');

  /* ---------- editor state ---------- */
  const [tile, setTile] = useState('#');
  /* the member of each piece family used last (palette.ts PAL_FAMILIES): the palette lists the family as it */
  const famLast = useRef<Record<string, string>>({});
  /* the pieces painted with last, newest first (the palette's Recent row), remembered on this device */
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('tb.editor.recent') || '[]');
      return Array.isArray(v) ? v.filter((c) => typeof c === 'string' && LEGEND[c]).slice(0, 8) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (!LEGEND[tile]) return;
    setRecent((r) => {
      if (r[0] === tile) return r;
      const n = [tile, ...r.filter((c) => c !== tile)].slice(0, 8);
      try { localStorage.setItem('tb.editor.recent', JSON.stringify(n)); } catch { /* this visit */ }
      return n;
    });
  }, [tile]);
  /* the material painted wall shapes get (Material row above the tiles) */
  const [mat, setMat] = useState<WallMat | 'plain'>('plain');
  /* Classic mode (editor/classicMode.ts): classic pieces and the simple tools only, remembered on this device; the
     default. Each map opens in it unless the map already has pieces it doesn't (openDoc) */
  const [classicMode, setClassicModeState] = useState(() => classicModeFor(defState));
  /* a curved piece or a wall style the brush tools put down instead of a tile (wallTools.tsx); picking a tile ends it */
  const [wallBrush, setWallBrush] = useState<WallBrush | null>(null);
  const wallBrushRef = useRef(wallBrush);
  wallBrushRef.current = wallBrush;
  useEffect(() => setWallBrush(null), [tile]);
  /* a wall style being dragged on */
  const wbDrag = useRef<{ last: P; group: string; erase: boolean } | null>(null);
  /* the Draw wall tool (cadTool.tsx) */
  const drawTool = useRef<CadTool | null>(null);
  /* the Free objects tool (objectTool.tsx) */
  const objTool = useRef<ObjTool | null>(null);
  /* the Track tool (trackTool.tsx), and what a hazard's "pick a track" goes back to when it's done */
  const trackTool = useRef<TrackTool | null>(null);
  /* the Race course tool (raceTool.tsx) */
  const raceTool = useRef<RaceTool | null>(null);
  /* the Height tool (heightTool.tsx) */
  const heightTool = useRef<HeightTool | null>(null);
  /* the Decor tool (decorTool.tsx), loaded with its drawings (game/decor) the first time it's needed */
  const decorTool = useRef<DecorTool | null>(null);
  /* the Hints tool (hintTool.tsx), loaded with the hints' drawings the first time it's needed or the map has hints */
  const hintTool = useRef<HintTool | null>(null);
  /* the Map art tool (artTool.tsx), and the art as the editor draws it (game/mapArt.ts) */
  const artTool = useRef<ArtTool | null>(null);
  const artView = useRef<ArtRenderer | null>(null);
  artView.current ??= new ArtRenderer();
  /* contraptions (editor/contraptionTool.tsx) */
  const ctTool = useRef<CtTool | null>(null);
  const trackBack = useRef<(id: string) => void>(() => {});
  const matRef = useRef(mat);
  matRef.current = mat;
  /* a wall of a material picked as its own tile ('=' typed, [ ], a search for "rubber wall"): Wall with that material,
     which paints the very same tile (ops.ts paint); and each family remembers its member */
  /* the pieces this mode lists (the palette's own filter): in Classic mode or on a classic map only classic ones */
  const classicOnly = !!defState.classic || classicMode;
  const palOk = (ch: string) => !classicOnly || (isClassicTile(ch) && !CHAR_MAT[ch]);
  const notHere = (ch: string) => (classicMode ? `${shortName(ch)} isn't in Classic mode. Pick All pieces in the top bar to use it.` : `${shortName(ch)} isn't in classic. Turn Classic off on the Map tab to use it.`);
  const lastOkTile = useRef(tile);
  const wasClassic = useRef(classicOnly);
  useEffect(() => {
    /* a classic compatible map (MapDef.classic): only classic pieces go on the brush, and walls stay plain. Classic just
       turned on: the nearest piece in its list, quietly; a piece that isn't in it picked another way (the eyedropper):
       the one you had, and why */
    const turnedOn = classicOnly && !wasClassic.current;
    wasClassic.current = classicOnly;
    if (classicOnly && !palOk(tile)) {
      setMat('plain');
      if (turnedOn || !palOk(lastOkTile.current)) setTile(brushFor(TILE_ORDER, tile, palOk, famLast.current));
      else {
        setTile(lastOkTile.current);
        setMsg({ text: notHere(tile), err: true });
      }
      return;
    }
    lastOkTile.current = tile;
    if ((defState.classic || classicMode) && mat !== 'plain') setMat('plain');
    if (CHAR_MAT[tile]) { setMat(CHAR_MAT[tile]); setTile('#'); return; }
    const f = FAMILY_OF[tile];
    if (f) famLast.current[f.id] = tile;
  }, [tile, mat, defState.classic, classicMode]);
  const [tool, setToolState] = useState<Tool>('pointer');
  const prevTool = useRef<Tool>('pointer');
  const [sym, setSym] = useState<Sym>('none');
  const [grid, setGrid] = useState(true);
  const [sel, setSelState] = useState<Rect | null>(null);
  const selRef = useRef<Rect | null>(null);
  const setSel = (r: Rect | null) => {
    selRef.current = r;
    setSelState(r);
  };
  const floatRef = useRef<Float | null>(null);
  const [floating, setFloating] = useState<Float['kind'] | null>(null);
  const [linkFrom, setLinkFrom] = useState<P | null>(null);
  /* the Pointer's inspector waiting for a map click (a portal's exit, a button to link) */
  const [picking, setPicking] = useState<Picking | null>(null);
  /* the hovered cell is shown by the status bar's own component (HoverPos), so moving the mouse doesn't re-render
     the whole editor; the canvas redraws its hover outline itself */
  const hoverPos = useRef<HoverStore>(null as unknown as HoverStore);
  hoverPos.current ??= hoverStore();
  const hoverRef = useRef<P | null>(null);
  const [clip, setClip] = useState<Clip | null>(() => readClip());
  const [clipHistory, setClipHistory] = useState<ClipEntry[]>(() => readClipHistory());
  const [tab, setTab] = useState<Tab>(() => (MAP_SCRIPTS_ON && new URLSearchParams(location.search).get('tab') === 'scripts' ? 'scripts' : 'map'));
  const [toolTab, setToolTab] = useState(false);
  const toolTabAuto = useRef(false);
  const [modal, setModal] = useState<Modal>(null);
  /* Play here (editor/playHere.tsx): the game over the editor, which waits underneath untouched; a group playtest's
     game sits there the same way */
  const [playingHere, setPlaying] = useState(false);
  const playing = playingHere || ptHere;
  /* Play here with the map's own settings (MapDef.game), or a plain warmup */
  const [playGame, setPlayGame] = useState(true);
  /* Keep existing: painting only fills floor and empty space, never over walls or pieces (remembered here) */
  const [keep, setKeepState] = useState(() => {
    try {
      return localStorage.getItem('tb.editor.keep') === '1';
    } catch {
      return false;
    }
  });
  const setKeep = (v: boolean) => {
    setKeepState(v);
    try {
      localStorage.setItem('tb.editor.keep', v ? '1' : '0');
    } catch {
      /* this visit only */
    }
  };
  /* right-click erasing is never held back */
  const only = (ch: string) => keep && ch !== '.';
  /* Play here starts where the pointer was (or where you last started) on the team you pick; its path stays drawn */
  const [playStart, setPlayStart] = useState<PlayStart>({ cell: null, team: TEAM_RED });
  const playStartRef = useRef(playStart);
  playStartRef.current = playStart;
  /* Play here from the menu: click the tile to start on (Esc cancels) */
  const [pickStart, setPickStartState] = useState(false);
  const pickStartRef = useRef(false);
  const setPickStart = (v: boolean) => {
    pickStartRef.current = v;
    setPickStartState(v);
  };
  const playTrail = usePlayTrail();
  const playTrailRef = useRef(playTrail);
  playTrailRef.current = playTrail;
  /* who can see it, picked in the publish dialog (shared/mapVisibility.ts) */
  const [pubVis, setPubVis] = useState<MapVisibility>('public');
  /* "Give credit to someone else" when publishing: the original author's name and an optional link (server/mapCredit.ts) */
  const [pubCredit, setPubCredit] = useState<{ on: boolean; name: string; url: string }>({ on: false, name: '', url: '' });
  const [newTab, setNewTabState] = useState<'blank' | 'template' | 'import'>('template');
  /* the Templates tab: the three key games first, every mode and mini-game one click deeper (More modes) */
  const [tplMore, setTplMore] = useState(false);
  const setNewTab = (t: 'blank' | 'template' | 'import') => { setNewTabState(t); setTplMore(false); };
  /* a template's hint (modeTemplates.ts needs): what makes the mode, on the tab it started in until dismissed */
  const [tplHint, setTplHint] = useState<{ tid: string; text: string } | null>(null);
  /* the Mode pieces tool (markTool.tsx) */
  const markTool = useRef<MarkTool | null>(null);
  const [msg, setMsgState] = useState<Msg | null>(null);
  const msgTimer = useRef(0);
  const setMsg = (m: Msg | null) => {
    setMsgState(m);
    clearTimeout(msgTimer.current);
    if (m) msgTimer.current = window.setTimeout(() => setMsgState(null), m.act ? 12000 : m.err ? 7000 : m.link ? 8000 : 4000);
  };
  /* a map that opened with all pieces although Classic is the choice (classicModeFor) says why */
  const sayOpenedAll = (d: MapDef) => {
    const n = notClassicCount(d);
    setMsg({ text: `Opened with all pieces: ${n} on this map ${n === 1 ? 'isn\'t' : 'aren\'t'} classic.` });
  };
  /* eslint-disable-next-line react-hooks/exhaustive-deps */
  useEffect(() => { if (!classicMode && readClassicMode()) sayOpenedAll(defState); }, []);
  const [busy, setBusy] = useState(false);
  /* a map just imported from Fortunate Maps: the bar over the map to test it at once (its document's key) */
  const [fmBar, setFmBar] = useState<{ key: string; name: string; author: string; url: string } | null>(null);
  /* offline: Publish, Update and Duplicate need the server; they say so instead of failing (ui/offline.tsx) */
  const online = useOnline();
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const viewingRef = useRef<Viewing | null>(null);
  viewingRef.current = viewing;
  const [draftId, setDraftIdState] = useState<string | null>(initial.current.draftId);
  const draftIdRef = useRef(draftId);
  const setDraftId = (id: string | null) => {
    draftIdRef.current = id;
    setDraftIdState(id);
  };
  const [save, setSave] = useState<{ state: 'idle' | 'saving' | 'saved' | 'error' | 'offline'; at?: number; err?: string }>({ state: 'idle' });
  /* offline mode: the open draft's server `updated` (a careful save's base) and its queue key if started offline */
  const baseRef = useRef<number | null>(initial.current.base);
  const offlineKeyRef = useRef<string | null>(initial.current.okey);
  /* ---------- several maps at once (editor/docs.ts) ---------- */
  /* the open map's document on this device (its key for good), kept as state too so a save writes the map of the
     same render to the same key */
  const docKey = useRef(initial.current.key ?? (EDITOR_TABS_LIVE ? newDocKey() : ''));
  const [docKeyS, setDocKeyS] = useState(docKey.current);
  const setDocKey = (k: string) => {
    docKey.current = k;
    setDocKeyS(k);
  };
  /* this browser tab, to the others; the document it shows and since when it edits it; read-only while another tab
     edits the same map */
  const tabId = useRef('');
  tabId.current ||= newTid();
  const liveK = useRef<string | null>(null);
  const liveSince = useRef(0);
  const [lockedOn, setLockedState] = useState(false);
  const lockedRef = useRef(false);
  const setLocked = (v: boolean) => {
    lockedRef.current = v;
    setLockedState(v);
  };
  /* this browser tab's map tabs and the one shown (kept in sessionStorage); the others' state while hidden */
  const [tabs0] = useState(() => {
    if (!EDITOR_TABS_LIVE) return { tabs: [] as TabRow[], active: '' };
    const sv = readSession();
    const url = location.pathname + location.search;
    const k0 = initial.current.key;
    const hit = sv.tabs.find((t) => (k0 && t.k === k0) || t.url === url);
    if (hit) return { tabs: sv.tabs, active: hit.tid };
    const row: TabRow = { tid: newTid(), k: k0, url, name: initial.current.def?.name || 'Untitled' };
    return { tabs: [...sv.tabs.filter((t) => !(t.k && t.k === k0)), row], active: row.tid };
  });
  const [tabs, setTabsState] = useState<TabRow[]>(tabs0.tabs);
  const tabsRef = useRef(tabs0.tabs);
  const setTabs = (l: TabRow[]) => {
    tabsRef.current = l;
    setTabsState(l);
  };
  const [activeTid, setActiveState] = useState(tabs0.active);
  const activeTidRef = useRef(tabs0.active);
  const setActive = (tid: string) => {
    activeTidRef.current = tid;
    setActiveState(tid);
  };
  const tabMem = useRef(new Map<string, TabMem>());
  /* the next map opened goes in a new tab (+, File › New, My maps) */
  const pendingTab = useRef(false);
  const switching = useRef(false);
  const updateRow = (ch: Partial<TabRow>) => {
    const l = tabsRef.current, i = l.findIndex((t) => t.tid === activeTidRef.current);
    if (i < 0) return;
    const n = { ...l[i], ...ch };
    if (n.k === l[i].k && n.url === l[i].url && n.name === l[i].name) return;
    setTabs(l.map((t, j) => (j === i ? n : t)));
  };
  const saving = useRef<Promise<void> | null>(null);
  /* the account is out of room for maps (server/mapRoom.ts): autosave waits until then; the copy on this device stays */
  const roomWait = useRef(0);
  /* a kept copy (id) or this device's copy (null) opened here (openUnsaved): deleted once a save holds it
     (editor/openedCopy.ts) */
  const openedCopy = useRef<OpenedCopy | null>(null);
  /* a shared draft just opened: its kept copies are offered once its session sends the map */
  const waitUnsaved = useRef<{ doc: string; n: number; owner: boolean } | null>(null);
  /* the unsaved copies offered (editor/unsavedPanel.tsx) */
  const [unsaved, setUnsaved] = useState<{ doc: string; owner: boolean; local: LocalCopy | null } | null>(null);
  /* a shared draft's session whose saves are refused (out of room): this browser keeps the map until one goes through */
  const sessionUnsaved = useRef(false);
  const [mine, setMine] = useState<MineList | null>(null);
  const [flash, setFlash] = useState<{ cells: P[]; until: number } | null>(null);
  const [zoomPct, setZoomPct] = useState(100);
  /* where the inspector goes (editor.css layouts): the side panel when it's beside the canvas, over the canvas when
     the panel is below it, and under the canvas on phones, so it never covers what you tapped */
  const layoutNow = () => (matchMedia('(max-width: 640px)').matches ? 'phone' : matchMedia('(max-width: 900px)').matches ? 'mid' : 'wide');
  const [layout, setLayout] = useState<'wide' | 'mid' | 'phone'>(layoutNow);
  /* the 2D | 3D switch (edit3d.tsx ViewSwitch): beside the zoom where the status bar has room for it (1500 px and up),
     else at the map's top right, so the status bar never overflows (it holds 729 px of chips, 843 with the switch) */
  const barWide = () => matchMedia('(min-width: 1500px)').matches;
  const [switchInBar, setSwitchInBar] = useState(barWide);
  useEffect(() => {
    const q = matchMedia('(min-width: 1500px)');
    const on = () => setSwitchInBar(barWide());
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);
  useEffect(() => {
    const qs = ['(max-width: 640px)', '(max-width: 900px)'].map((q) => matchMedia(q));
    const on = () => setLayout(layoutNow());
    for (const q of qs) q.addEventListener('change', on);
    return () => qs.forEach((q) => q.removeEventListener('change', on));
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);
  /* Tablets and phones (editor.css): the side panel is a sheet over the map, and on phones the palette too, opened
     from the status bar and the bottom bar; closed, the map fills the screen. Desktop folds the panel instead. */
  const compact = layout !== 'wide';
  const [sheet, setSheet] = useState<null | 'pieces' | 'panel'>(null);
  useEffect(() => setSheet(null), [layout]);
  /* the map's context menu (editor/ctxMenu.tsx): a right-click with the Pointer, or a long press */
  const [ctx, setCtx] = useState<{ x: number; y: number; p: P } | null>(null);
  const closeCtx = useCallback(() => setCtx(null), []);
  /* the Pointer handed a click to a piece's own tool (a free object, a contraption, a track, a race line): clicking off
     it goes back to the Pointer */
  const ptrDelegate = useRef(false);
  /* ...or Paint, Line or Box did (a click on a piece picks it): clicking off it goes back to that tool */
  const delegateFrom = useRef<'paint' | 'line' | 'rect' | 'outline' | null>(null);
  const lastPick = useRef<{ x: number; y: number; i: number; n?: number } | null>(null);
  /* a second press turned out a drag: handled as a plain press, on what's picked now */
  const cycAgain = useRef(false);
  /* a Ctrl or Cmd click let go without moving, replayed as the press it was (not as a pan) */
  const modReplay = useRef(false);
  const hoverPick = useRef<PtrPick | null>(null);
  /* the name of what a Pointer click would pick, shown by the pointer */
  const hoverName = useRef('');
  /* a phone's Pieces sheet closes once something is picked, so the next tap places it */
  const pickedFromSheet = () => { if (layout === 'phone') setSheet(null); };

  /* the big tools' files (editor/toolLoad.ts): a render once one is in makes its tool (below). A tool picked before its
     file is in is picked when it comes (unless another was picked meanwhile), and what was to be done with it then. */
  const [, setToolsIn] = useState(0);
  const toolRefs = { draw: drawTool, obj: objTool, ct: ctTool, art: artTool, decor: decorTool, hint: hintTool } as const;
  const toolIn = (k: BigTool) => loadTool(k).then(() => flushSync(() => setToolsIn((n) => n + 1)));
  const toolFailed = () => setMsg({ text: 'That tool didn’t load. Check your connection and try again.', err: true });
  const withTool = (k: BigTool, f: () => void) => {
    if (toolRefs[k].current) f();
    else void toolIn(k).then(f, toolFailed);
  };
  const toolWant = useRef(0);
  const setToolLatest = useLatest((t: Tool) => setTool(t));
  /* the map's own drawn walls, objects, contraptions and art: their tools come, for the Pointer's picks */
  useEffect(() => {
    const c = canonNow();
    const want: BigTool[] = [];
    if (def.drawn?.length) want.push('draw');
    if (def.objects?.length) want.push('obj');
    if (def.contraptions?.length || c.contraptions?.length) want.push('ct');
    if (def.art?.layers.length || c.art?.layers.length) want.push('art');
    if (def.art?.decor?.items?.length) want.push('decor');
    if (hintLayerOf(def.art)) want.push('hint');
    /* (development builds: every tool at once, for the browser test scripts' window.__ctTool and __artTool) */
    for (const k of import.meta.env.DEV ? (['draw', 'obj', 'ct', 'art', 'decor', 'hint'] as const) : want) if (!toolRefs[k].current) void toolIn(k).catch(() => {});
  }, [def]);
  const setTool = (t: Tool) => {
    /* Classic mode keeps the simple tools (its keys still pick those) */
    if (classicMode && !CLASSIC_TOOLS.has(t)) {
      setMsg({ text: `${TOOLS.find((x) => x.id === t)?.name ?? 'That tool'} isn't in Classic mode. Pick All pieces in the top bar for every tool.` });
      return;
    }
    const want = ++toolWant.current;
    if (isBigTool(t) && !toolRefs[t].current) {
      void toolIn(t).then(() => void (toolWant.current === want && setToolLatest(t)), toolFailed);
      return;
    }
    ptrDelegate.current = false;
    delegateFrom.current = null;
    if (t !== 'draw') drawTool.current?.cancel();
    if (t !== 'race') raceTool.current?.cancel();
    if (t !== 'height') heightTool.current?.cancel();
    if (t !== 'mark') markTool.current?.cancel();
    if (t !== 'art') artTool.current?.cancel();
    if (t !== 'hint') { hintTool.current?.finishLine(); hintTool.current?.cancel(); }
    if (t !== 'decor') decorTool.current?.cancel();
    /* (the Decor tool's props are in the palette's Decor tab) */
    else if (tool !== 'decor') { setPalTab('Decor'); setPalQuery(''); }
    if (t !== 'track') {
      trackTool.current?.cancel();
      trackBack.current = () => {};
    }
    if (t !== tool) prevTool.current = tool === 'pick' ? prevTool.current : tool;
    /* (a painter picked here, by its key or on the rail is the Paint control's choice too, remembered) */
    if (isPaintTool(t) && painterRef.current.kind !== t) setPainter({ ...painterRef.current, kind: t });
    setToolState(t);
    setLinkFrom(null);
    setPicking(null);
  };

  /* the map as the canvas shows it, parsed once a version (a stroke's cells are parsed as they're painted: setDef) */
  const parseKept = useRef<{ def: MapDef; vf: ViewState; m: ParsedMap | null } | null>(null);
  const parseView = (d: MapDef, v: ViewState): ParsedMap | null => {
    const k = parseKept.current;
    if (k && k.def === d && k.vf === v) return k.m;
    let m: ParsedMap | null;
    try {
      /* shapes hidden in the Draw wall tool's list are left out of the editor's view (they still play), and so are
         kinds hidden in the View panel */
      const vd = viewDef(v, d);
      m = parseMap(vd.drawn?.some((x) => x.hide) ? { ...vd, drawn: vd.drawn.filter((x) => !x.hide) } : vd);
    } catch {
      m = null;
    }
    parseKept.current = { def: d, vf: v, m };
    return m;
  };
  const parsed = useMemo<ParsedMap | null>(() => parseView(def, vf), [def, vf]);
  const parsedRef = useRef(parsed);
  parsedRef.current = parsed;
  const { w, h } = mapSize(def);
  /* the map itself (the view of the ground on a map with one layer is the map) */
  const canon = useMemo(() => swapLayer(def, layer), [def, layer]);
  /* problems are found on the map itself; their cells come back as this view has them (cells on other layers keep
     their layer, and are marked only once you're on it) */
  /* (a big map: the whole-map checks below run once edits pause and no stroke is going, not on every painted cell;
     editor/settled.ts) */
  const bigMap = w * h > SETTLE_CELLS;
  /* (the view's map too, for the Tags box: one settle, one render, for all of them) */
  const checked = useSettled(useMemo(() => ({ canon, layer, def }), [canon, layer, def]), bigMap ? 300 : 0, () => !!action.current);
  const problems = useMemo(() => {
    const { canon, layer } = checked;
    const list = findProblems(canon);
    if (!layer) return list;
    return list.map((p) => ({ ...p, cells: p.cells.map((c) => mapCell(c[0], c[1], swapIdx((c as MapCell)[2] ?? 0, layer)) as P) }));
  }, [checked]);
  const errors = problems.filter((p) => p.level === 'error');
  /* (the Tags box's auto tags, on the same settled terms) */
  const tagsDef = checked.def;
  /* the blocking problems right now, for Publish and Save (the list above may be a moment behind on a big map) */
  const errorsNow = () => (checked.canon === canon ? errors : findProblems(canonNow()).filter((p) => p.level === 'error'));
  /* the quality score (shared/mapQuality.ts) as you edit, worked out a moment after you stop: on a big map with the
     settled checks above, in the same render; on a small one 300 ms after the last edit. (qLast: a big map's last
     score, shown if it shrinks to small until that one's ready.) */
  const qBig = useMemo(() => (bigMap ? mapQualityNow(checked.canon) : null), [checked, bigMap]);
  const [qSmall, setQSmall] = useState(() => (bigMap ? null : mapQualityNow(canon)));
  const qLast = useRef<ReturnType<typeof mapQualityNow> | null>(null);
  if (qBig) qLast.current = qBig;
  useEffect(() => {
    if (bigMap) return;
    const t = window.setTimeout(() => {
      qLast.current = null;
      setQSmall(mapQualityNow(checked.canon));
    }, 300);
    return () => clearTimeout(t);
  }, [checked, bigMap]);
  const quality = (qBig ?? qLast.current ?? qSmall)!;
  /* focus mode: the site header hidden (lib/editorFocus.ts) */
  const focus = useEditorFocus();
  /* the right panel folded away (lib/editorFocus.ts); opening a tab from elsewhere unfolds it */
  const panelOff = useEditorPanelOff();
  const tutorialOn = useTutorialOn();
  const openTab = (t: Tab) => {
    setTab(t);
    setToolTab(false);
    toolTabAuto.current = false;
    if (compact) setSheet('panel');
    else if (editorPanelOff()) setEditorPanelOff(false);
  };
  /* the status bar's panel button, \ and View › panel */
  const togglePanel = () => (compact ? setSheet((v) => (v === 'panel' ? null : 'panel')) : setEditorPanelOff(!editorPanelOff()));
  const panelShown = compact ? sheet === 'panel' : !panelOff;
  const [menu, setMenu] = useState<MenuName | 'All' | 'History' | null>(null);
  /* the History list opens on the step you're on */
  useEffect(() => {
    if (menu === 'History') requestAnimationFrame(() => document.querySelector('.tbe-history li.on')?.scrollIntoView({ block: 'nearest' }));
  }, [menu]);
  /* the phone's one menu hangs under its button, across the screen */
  const [allTop, setAllTop] = useState(0);
  /* when this device's copy was last saved on purpose (signed out) */
  const [localSaved, setLocalSaved] = useState(0);
  /* a viewer on a shared map, or one whose access ended, only looks */
  const editable = !viewing && !(collabDoc && (collabRole === 'viewer' || collabStatus === 'ended' || collabStatus === 'connecting')) && !(collabCode && collabRole === 'viewer') && !lockedOn;
  const histKey = DRAFT_LINKS_ON && editable && !adminEdit && !floating && !(collabCode && !collabDoc) ? collabDoc ?? draftId ?? `local:${docKeyS}` : null;
  const snapNow = useAutoSnap({ key: histKey, def: canon, by: me ? me.displayName || me.name : 'You', peers, owner: !collabDoc || collabRole === 'owner' });
  const ownPublished = def.id.startsWith('u-') && !!mine?.maps.some((m) => m.id === def.id);
  /* the top bar's Publish button: its tip, and its name where the phone shows only the icon */
  const publishTip = !online ? 'Publish needs a connection' : ownPublished ? 'Update: puts your changes on the published map' : 'Publish: puts the map on the site, public, unlisted or private, so people can play it';
  /* the Versions list in the Map tab reloads after each publish or update */
  const [verKey, setVerKey] = useState(0);

  /* ---------- view: zoom and pan (CSS px per tile, map origin in the canvas) ---------- */
  const view = useRef({ s: 24, x: 0, y: 0 });
  const fitPending = useRef(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  /* the 3D edit view (editor/edit3d.tsx, View › 3D view, Shift+T): its host is this render's handlers */
  const ed3Host = {
    canvas: () => canvasRef.current,
    wrap: () => wrapRef.current,
    redraw: () => requestDraw(),
    tool: () => tool,
    switchLayer: (l: number) => switchLayer(l),
    layerName: (l: number) => layerLabel(canonNow(), l),
    hoverOff: () => { setHover(null); if (hoverPick.current || hoverName.current) { hoverPick.current = null; hoverName.current = ''; requestDraw(); } },
    say: (text: string, err?: boolean) => setMsg({ text, err }),
    view2d: () => view.current,
  };
  const ed3 = useRef<Edit3D | null>(null);
  ed3.current ??= new Edit3D(ed3Host);
  ed3.current.setHost(ed3Host);
  const on3d = useEdit3DOn(ed3.current);
  useEffect(() => () => ed3.current?.dispose(), []);
  /* development builds: the 3D edit view, for browser test scripts (scripts/editor-3d-e2e.mjs) */
  if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __edit3d?: Edit3D }).__edit3d = ed3.current;
  const miniRef = useRef<HTMLCanvasElement>(null);
  const hoverTipRef = useRef<HTMLDivElement>(null);
  /* The palette's hover card: a tile's icon, name, what it does, its key and material. Instant on hover; a long press
     on touch. Fixed, like the rail tips, so the palette's scrolling never clips it. (Its own small store and component,
     TileCard: hovering along the tiles draws only the card, not the whole editor.) */
  const cardStore = useRef<TileCardStore | null>(null);
  const setTileCard = (cardStore.current ??= tileCardStore()).set;
  const pressTimer = useRef(0);
  const cardAt = useRef(0);
  const showTileCard = (ch: string, el: HTMLElement) => {
    cardAt.current = performance.now();
    const r = el.getBoundingClientRect();
    /* beside the tile; above it when there's no room beside (the palette along the bottom on a phone) */
    const above = r.right + 280 > innerWidth;
    setTileCard(above
      ? { ch, x: Math.round(Math.max(8, Math.min(r.left, innerWidth - 268))), y: Math.round(r.top - 8), above }
      : { ch, x: Math.round(r.right + 10), y: Math.round(r.top + r.height / 2), above });
  };
  const drawReq = useRef(0);
  const drawRef = useRef<() => void>(() => {});
  const requestDraw = useCallback(() => {
    if (!drawReq.current) drawReq.current = requestAnimationFrame(() => {
      drawReq.current = 0;
      drawRef.current();
    });
  }, []);
  /* a test game started: the quick start's last step is done */
  useEffect(() => { if (playing) markQuickStart('test'); }, [playing]);
  /* Play here's path and start point show on the map */
  useEffect(() => requestDraw(), [playTrail, playStart, playing, pickStart, requestDraw]);
  const wallHost = useRef({ commit: (_n: MapDef, _g?: string) => {}, say: (_t: string, _e?: boolean) => {} });
  wallHost.current = { commit: (n, g) => commit(n, g), say: (t, e) => setMsg({ text: t, err: e }) };
  const symRef = useRef(sym);
  symRef.current = sym;
  /* M and the rail's button: mirror, turned, off, saying which (the icon alone was easy to miss) */
  const cycleSym = () => {
    const n = SYM_NEXT[symRef.current];
    symRef.current = n;
    setSym(n);
    setMsg({ text: n === 'none' ? 'Symmetry off' : `Symmetry: ${SYM_LABEL[n].toLowerCase()}` });
  };
  const meRef = useRef(me);
  meRef.current = me;
  if (toolMods.obj) objTool.current ??= new toolMods.obj.ObjTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    sym: () => symRef.current,
    scale: () => view.current.s,
  });
  if (toolMods.ct) ctTool.current ??= new toolMods.ct.CtTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    sym: () => symRef.current,
    scale: () => view.current.s,
    layer: () => layerRef.current,
    cadSel: () => (drawTool.current?.sel ?? []).filter((q) => q.length === 1).map((q) => q[0]),
    tileSel: () => selRef.current,
  });
  /* development builds: the Contraptions tool, for browser test scripts (scripts/contraptions-shots.mjs) */
  if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __ctTool?: CtTool | null }).__ctTool = ctTool.current;
  trackTool.current ??= new TrackTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    scale: () => view.current.s,
  });
  markTool.current ??= new MarkTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    scale: () => view.current.s,
  });
  raceTool.current ??= new RaceTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    scale: () => view.current.s,
  });
  heightTool.current ??= new HeightTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    scale: () => view.current.s,
    sym: () => symRef.current,
  });
  if (toolMods.art) artTool.current ??= new toolMods.art.ArtTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    scale: () => view.current.s,
    floor: () => layerRef.current,
    floors: () => 1 + (defRef.current.layers?.length ?? 0),
    /* the eyedropper on the map: the canvas's colour under the point */
    pixel: (p) => {
      const c = canvasRef.current;
      if (!c) return null;
      const dpr = c.width / Math.max(1, c.clientWidth);
      const x = Math.round((view.current.x + p[0] * view.current.s) * dpr), y = Math.round((view.current.y + p[1] * view.current.s) * dpr);
      if (x < 0 || y < 0 || x >= c.width || y >= c.height) return null;
      const d = c.getContext('2d')!.getImageData(x, y, 1, 1).data;
      return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
    },
  });
  if (toolMods.decor) decorTool.current ??= new toolMods.decor.DecorTool({
    def: () => defRef.current,
    parsed: () => parseMap(defRef.current),
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    scale: () => view.current.s,
  });
  if (toolMods.hint) hintTool.current ??= new toolMods.hint.HintTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    scale: () => view.current.s,
  });
  /* development builds: the Map art tool, for browser test scripts (scripts/map-art-e2e.mjs) */
  if (import.meta.env.DEV && typeof window !== 'undefined') Object.assign(window as object, { __artTool: artTool.current, __artView: artView.current, __decorTool: decorTool.current, __hintTool: hintTool.current });
  if (toolMods.draw) drawTool.current ??= new toolMods.draw.CadTool({
    def: () => defRef.current,
    commit: (n, g) => wallHost.current.commit(n, g),
    say: (t, e) => wallHost.current.say(t, e),
    redraw: () => requestDraw(),
    sym: () => symRef.current,
    scale: () => view.current.s,
    signedIn: () => !!meRef.current,
    locked: () => isLocked(vfRef.current, 'shapes'),
    center: () => {
      const el = wrapRef.current, v = view.current, { w: mw, h: mh } = mapSize(defRef.current);
      const cx = el ? (el.clientWidth / 2 - v.x) / v.s : mw / 2, cy = el ? (el.clientHeight / 2 - v.y) / v.s : mh / 2;
      return [Math.round(Math.max(1, Math.min(mw - 1, cx)) * 4) / 4, Math.round(Math.max(1, Math.min(mh - 1, cy)) * 4) / 4];
    },
  });
  const fitScale = () => {
    const el = wrapRef.current;
    const { w: mw, h: mh } = mapSize(defRef.current);
    if (!el) return 16;
    return Math.max(0.5, Math.min(40, Math.min((el.clientWidth - 48) / mw, (el.clientHeight - 48) / mh)));
  };
  /* when the zoom last changed: while it's changing, the map picture already drawn is scaled rather than drawn again at
     every step (see draw); it's drawn sharp once the zoom rests */
  const zoomedAt = useRef(0);
  const zoomRest = useRef(0);
  const setView = (s: number, x: number, y: number) => {
    if (s !== view.current.s) zoomedAt.current = performance.now();
    view.current = { s, x, y };
    const pct = Math.round((s / 24) * 100);
    setZoomPct((z) => (z === pct ? z : pct));
    requestDraw();
  };
  const fit = () => {
    const el = wrapRef.current;
    if (!el) return;
    const s = fitScale();
    const { w: mw, h: mh } = mapSize(defRef.current);
    setView(s, Math.round((el.clientWidth - mw * s) / 2), Math.round((el.clientHeight - mh * s) / 2));
  };
  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    const el = wrapRef.current;
    if (!el) return;
    const v = view.current;
    const s = Math.max(Math.min(0.5, fitScale()), Math.min(MAX_S, v.s * factor));
    const px = cx ?? el.clientWidth / 2, py = cy ?? el.clientHeight / 2;
    setView(s, px - (px - v.x) * (s / v.s), py - (py - v.y) * (s / v.s));
  };
  /* a zoom level in percent (100% = 24 px per tile), around the middle of the view */
  const zoomTo = (pct: number) => zoomAt((pct / 100) * 24 / view.current.s);
  const centerOn = (p: P, minScale = 18) => {
    const el = wrapRef.current;
    if (!el) return;
    const s = Math.max(view.current.s, minScale);
    setView(s, el.clientWidth / 2 - (p[0] + 0.5) * s, el.clientHeight / 2 - (p[1] + 0.5) * s);
  };

  /* ---------- opening maps ---------- */
  /* key: the document it is on this device (else the draft's, else a new one) */
  const openDoc = (next: MapDef, opts: { draftId: string | null; base?: number | null; view?: Viewing | null; url?: string; dirty?: boolean; inSession?: boolean; admin?: { id: string; builtin: boolean; edited: boolean }; key?: string }) => {
    if (EDITOR_TABS_LIVE) {
      /* +, File › New, My maps: the map you had stays in its own tab */
      if (pendingTab.current) {
        pendingTab.current = false;
        pushTabRow();
      }
      const k = opts.key ?? (opts.draftId ? docForDraft(opts.draftId) : null) ?? newDocKey();
      setDocKey(k);
      /* the same map open in another of this tab's map tabs moves here */
      const dup = tabsRef.current.filter((t) => t.tid !== activeTidRef.current && t.k === k);
      if (dup.length) {
        for (const t of dup) tabMem.current.delete(t.tid);
        setTabs(tabsRef.current.filter((t) => !dup.includes(t)));
      }
    }
    baseRef.current = opts.base ?? null;
    offlineKeyRef.current = null;
    setAdminEdit(opts.admin ?? null);
    /* opening another map takes you out of a shared session, so it doesn't replace everyone's map */
    if (collab.current && !opts.inSession) stopCollab();
    /* a guest's unsaved-to-account work is set aside, not replaced, when they open something else */
    if (!EDITOR_TABS_LIVE && !me && !viewingRef.current && dirty.current && defRef.current.tiles.length) stashGuestMap(canonNow());
    cancelFloat();
    undoStack.current = [];
    redoStack.current = [];
    groupRef.current = null;
    dirty.current = !!opts.dirty;
    setDraftId(opts.draftId);
    setViewing(opts.view ?? null);
    setFmBar(null);
    setSel(null);
    setLinkFrom(null);
    setSave({ state: 'idle' });
    /* a map opens on its ground */
    layerRef.current = 0;
    setLayerState(0);
    setDef(next);
    /* Classic mode, the saved choice, except a map with pieces the classic game doesn't opens with all of them, so
       none of its layers or settings are hidden (nothing on the map changes, and the choice stays as saved) */
    const cm = classicModeFor(next);
    setClassicModeState(cm);
    if (cm) setToolState((t) => (CLASSIC_TOOLS.has(t) ? t : 'pointer'));
    if (!cm && readClassicMode()) sayOpenedAll(next);
    fitPending.current = true;
    if (opts.view) setTool('pointer');
    const url = opts.url ?? (opts.draftId ? `/editor?draft=${opts.draftId}` : EDITOR_TABS_LIVE ? `/editor?d=${docKey.current}` : '/editor');
    navigate(url, true);
    if (EDITOR_TABS_LIVE) updateRow({ k: opts.view || opts.admin ? null : docKey.current, url, name: next.name || 'Untitled' });
    bump();
  };
  /* guests have one map on this device; replacing one with work in it asks first */
  const okToReplace = async () => {
    /* (several maps at once: every map keeps its own copy on this device) */
    if (me || EDITOR_TABS_LIVE) return true;
    const saved = readLocal().def;
    /* (untouched: the first map, walled, or one made with New > Blank, all floor) */
    const untouched = [blankMap(36, 22), blankOf(36, 22, 'ctf')].some((b) => saved && saved.name === b.name && JSON.stringify(saved.tiles) === JSON.stringify(b.tiles));
    if (!saved || untouched) return true;
    return confirmUi(`Replace ${saved.name || 'the map'} saved on this device? Sign in to keep several drafts.`, { ok: 'Replace', danger: true });
  };
  const remix = async (map: MapDef, id: string) => {
    if (!(await okToReplace())) return;
    const source = map.source ?? { from: `Remix of ${map.name}`.slice(0, 60), author: map.author || 'TagBalls', url: `${location.origin}/map/${encodeURIComponent(id)}` };
    /* "<title> remix", or "<title> remix 2" ... when you already have one (shared/mapTitles.ts) */
    const remixName = PAGING_LIVE ? freeTitle(`${map.name.slice(0, TITLE_MAX - 6).trim()} remix`, mine?.maps.map((m) => m.name) ?? []) : `${map.name} remix`.slice(0, 40);
    openDoc({ ...map, id: 'new', name: remixName, author: me?.name ?? '', source }, { draftId: null, dirty: true });
    setMsg({ text: me ? `Remixing ${map.name}. It saves to your drafts as you edit.` : `Remixing ${map.name}. Sign in to save it to your account.` });
  };

  const loadMine = useCallback(async () => {
    if (!me) return null;
    try {
      const r = await api<MineList>('/drafts');
      setMine(r);
      return r;
    } catch {
      return null;
    }
  }, [me]);

  /* A draft from your account, or one shared with you. A shared one (it has people, or it's someone else's) opens in
     its live session, so everyone on it edits the same copy. */
  const openDraft = async (id: string) => {
    await flush();
    /* offline: edits waiting to sync, the copy kept offline (Settings, Offline), or the one already open here */
    if (!isOnline()) {
      const q = queuedDraft(id);
      if (q) return openDoc(q.map, { draftId: id, base: q.base });
      const kept = await offlineMapDef(id);
      if (kept) return openDoc(kept.def, { draftId: id, base: kept.updated ?? null });
      if (id === draftIdRef.current) return;
      throw new Error('You’re offline. This draft opens when you’re back online.');
    }
    const r = await api<{ draft: { id: string; map: MapDef; updated?: number; role?: CollabRole; shared?: number; pending?: number } }>(`/drafts/${id}`);
    const shared = (r.draft.role && r.draft.role !== 'owner') || (r.draft.shared ?? 0) > 0;
    /* live sessions' maps that could not be saved (server/mapRoom.ts keepPending), and this device's own copy: offered
       once the draft is open (a shared one: once its session has sent the map) */
    const own = !r.draft.role || r.draft.role === 'owner';
    if (shared) waitUnsaved.current = { doc: r.draft.id, n: r.draft.pending ?? 0, owner: own };
    else setTimeout(() => offerUnsaved(r.draft.id, own, r.draft.map, r.draft.pending ?? 0), 0);
    /* several maps at once: this device's copy with edits not saved yet wins (it saves itself next); a shared
       draft's live session has the say */
    const k = EDITOR_TABS_LIVE ? docForDraft(r.draft.id) : null;
    const loc = k ? readDoc(k) : null;
    if (loc && !loc.synced && !shared) return openDoc(loc.def, { draftId: r.draft.id, base: loc.base ?? r.draft.updated ?? null, dirty: true, key: k! });
    openDoc(r.draft.map, { draftId: r.draft.id, base: r.draft.updated ?? null });
    if (shared) joinDoc(r.draft.id);
  };
  const offerUnsaved = (doc: string, owner: boolean, now: MapDef, n: number) => {
    let local = readSessionCopy(doc);
    if (local && !diffMap(now, local.map)) {
      keepSessionCopy(doc, null);
      local = null;
    }
    if (!(owner && n > 0) && !local) return;
    setUnsaved({ doc, owner, local });
    setModal('unsaved');
  };
  /* Open: the copy goes in as one change you can undo (the map before it goes to Draft history; in a live session it
     goes to everyone). A kept copy is deleted on the server once a save that went through holds it (an Undo of the
     Open before that leaves it listed). */
  const openUnsaved = (map: MapDef, copy: number | null) => {
    const doc = unsaved?.doc;
    /* (in a live session the room's save already on its way holds the map before it: the next one is the first with it) */
    const skip = collabDoc ? 1 : 0;
    const before = canonNow();
    void restoreSnap(map).then(() => {
      if (doc) openedCopy.current = openedCopyOf(doc, copy, before, canonNow(), skip);
      setMsg({ text: 'Opened. The map before it is in Draft history.' });
    });
  };
  /* a save went through with this map: when it holds the opened copy (editor/openedCopy.ts holdsCopy), the copy is in
     the draft now and is deleted (the server's, or this device's), as the player chose to open it */
  const dropOpened = (saved: MapDef) => {
    const o = openedCopy.current;
    if (!o) return;
    if (o.skip > 0) return void o.skip--;
    if (!holdsCopy(o, saved)) return;
    openedCopy.current = null;
    if (o.id === null) keepSessionCopy(o.doc, null);
    else void api(`/drafts/${o.doc}/pending/${o.id}`, { method: 'DELETE' }).catch(() => {});
  };
  /* your own published map: its newest draft if there is one, otherwise the map itself */
  const openOwnMap = async (id: string, list: MineList | null) => {
    const d = list?.drafts.find((x) => x.published === id);
    if (d) return openDraft(d.id);
    await flush();
    const r = await api<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}`);
    openDoc(r.map, { draftId: null, url: `/editor?map=${encodeURIComponent(id)}` });
  };

  /* Your edits since the last op, sent to the session (held as pending while reconnecting). */
  const flushLocal = () => {
    /* (the session has the map itself, never this tab's view of a layer) */
    const c = collab.current, base = synced.current, cur = canonNow();
    if (!c || !c.ready || !base || cur === base) return;
    synced.current = cur;
    const p = diffMap(base, cur);
    const sh = shiftOut.current;
    shiftOut.current = null;
    if (!p) return;
    if (p.rows && sh && (sh[0] || sh[1])) p.shift = [sh[0], sh[1]];
    c.edit(p);
  };
  /* Someone else's change, into your history too: undo and redo only ever take back your own changes. */
  const rebaseHistory = (before: MapDef, after: MapDef, p: MapPatch) => {
    /* (history holds the map itself, as the session does) */
    const move = (list: Hist[]) =>
      list.map((m) => ({
        ...m,
        def: rebaseSnapshot(m.def, before, after, p),
        sel: m.sel && p.shift ? { ...m.sel, x: m.sel.x + p.shift[0], y: m.sel.y + p.shift[1] } : m.sel,
      }));
    undoStack.current = move(undoStack.current);
    redoStack.current = move(redoStack.current);
  };
  /* The session's view replaced yours (a remote edit, a confirmed one moved by the server, or the whole map). */
  const showView = (next: MapDef) => {
    synced.current = next;
    if (next === canonNow()) return;
    setCanon(next);
    bump();
  };

  const joinCollab = (target: { code: string; key?: string } | { doc: string; key?: string }, owner: boolean) => {
    collab.current?.close();
    const code = 'code' in target ? target.code : null, doc = 'doc' in target ? target.doc : null;
    setCollabCode(code ?? doc);
    setCollabDoc(doc);
    setCollabRole(null);
    /* your role on joining isn't news; a change after that is */
    let roleKnown = false;
    const c = new Collab(target, owner ? () => canonNow() : null, {
      onFlush: flushLocal,
      onState: (view, first) => {
        roleKnown = true;
        if (first && code && !owner) {
          synced.current = view;
          return openDoc(view, { draftId: null, url: `/editor?collab=${code}`, dirty: true, inSession: true });
        }
        /* a draft's session: what was not saved of it (offerUnsaved), once */
        if (first && doc) {
          const w = waitUnsaved.current?.doc === doc ? waitUnsaved.current : null;
          waitUnsaved.current = null;
          setTimeout(() => offerUnsaved(doc, w?.owner ?? false, view, w?.n ?? 0), 0);
        }
        const before = canonNow();
        const p = diffMap(before, view);
        if (p) rebaseHistory(before, view, p);
        showView(view);
      },
      onRemote: (op, before, after) => {
        rebaseHistory(before, after, op.p);
        if (op.p.shift && selRef.current) setSel({ ...selRef.current, x: selRef.current.x + op.p.shift[0], y: selRef.current.y + op.p.shift[1] });
        if (!doc) dirty.current = true;
        showView(after);
      },
      onConfirm: (view) => {
        const cur = canonNow();
        if (diffMap(cur, view)) showView(view);
        else synced.current = cur;
      },
      onPeers: (list) => {
        peersRef.current = list;
        setPeers(list);
        requestDraw();
      },
      onCursor: () => requestDraw(),
      onRole: (r) => {
        setCollabRole(r);
        if (r === 'viewer' && doc) {
          cancelFloat();
          if (roleKnown) setMsg({ text: 'You can view this map now, not edit it.' });
        }
      },
      onSaved: (at) => {
        setDocSaved(at);
        dirty.current = false;
        if (sessionUnsaved.current) {
          sessionUnsaved.current = false;
          if (doc) keepSessionCopy(doc, null);
        }
        if (doc && openedCopy.current?.doc === doc) dropOpened(canonNow());
      },
      onNotSaved: (text, kept) => {
        sessionUnsaved.current = true;
        if (doc) keepSessionCopy(doc, canonNow());
        const tail = typeof kept === 'number' ? ` Kept for ${collab.current?.role === 'owner' ? 'you' : 'the owner'} until ${new Date(kept).toLocaleDateString([], { month: 'short', day: 'numeric' })}.` : kept === false ? ' Download your copy now.' : '';
        setMsg({ text: `${text}${tail}`, err: true, act: { label: 'Download', run: () => download(tagballsFile(canonNow())) } });
      },
      onChat: (lines, all) => setCollabChat((now) => (all ? lines : [...now, ...lines].slice(-60))),
      onTest: (room, by) => {
        try { sessionStorage.setItem('tb.collab.back', code ?? doc ?? ''); } catch { /* private mode */ }
        setMsg({ text: `${by} started a test.` });
        navigate(`/g/${room}`);
      },
      /* group playtests (editor/playtest.tsx): everyone in and out together */
      onPlaytest: (p, act, by) => {
        setPt(p);
        if (!p || act === 'out' || act === 'end') setPtHere(false);
        if (act === 'in') {
          /* whoever asked goes first, so the game's host is them; everyone else a moment later */
          const mine = ptAsked.current;
          ptAsked.current = false;
          if (mine) setPtHere(true);
          else setTimeout(() => setPtHere(!!collab.current?.pt?.in), 400);
          if (!mine && by) setMsg({ text: `${by} brought everyone into the game.` });
        } else if (act === 'out' && by) setMsg({ text: `${by} brought everyone back to the editor.` });
        else if ((act === 'push' || act === 'keep') && by) setMsg({ text: `${by} pushed the latest changes.` });
        else if (act === 'end' && by) setMsg({ text: `${by} ended the playtest.` });
      },
      onPlaytestGone: (want) => void openPlaytestRoom(want === 'in'),
      onKeys: (k) => setPtKeys(k),
      onStatus: (st, why) => {
        setCollabStatus(st);
        if (st === 'ended' && doc) {
          cancelFloat();
          peersRef.current = [];
          setPeers([]);
          /* in by a link that's off now: the bar says so */
          if (why) setLinkInfo((li) => (li ? { ...li, err: why } : li));
        }
        if (why) setMsg({ text: why, err: true });
      },
    });
    collab.current = c;
    setCollabRole(c.role);
    setPtKeys(code ? ownKeys(code) : null);
  };
  /* this browser's copy of a draft (keepSessionCopy), or null */
  const readSessionCopy = (doc: string): LocalCopy | null => {
    try {
      const v = JSON.parse(localStorage.getItem(`tb.collab.unsaved.${doc}`) ?? 'null') as LocalCopy | null;
      return v && typeof v.at === 'number' && v.map && Array.isArray(v.map.tiles) ? v : null;
    } catch {
      return null;
    }
  };
  /* a shared draft session's map while its saves are refused (onNotSaved): this browser's own copy, kept per draft
     until a save goes through (null drops it); offered back when the draft opens here again (offerUnsaved) */
  const keepSessionCopy = (doc: string, map: MapDef | null) => {
    try {
      if (map) localStorage.setItem(`tb.collab.unsaved.${doc}`, JSON.stringify({ at: Date.now(), map }));
      else localStorage.removeItem(`tb.collab.unsaved.${doc}`);
    } catch {
      /* private mode or full: the Download button still works */
    }
  };
  /* a shared draft's session; the draft is already open */
  const joinDoc = (doc: string) => {
    synced.current = null;
    joinCollab({ doc }, false);
  };
  /* A draft's link (shared/draftLinks.ts, /editor?draft=<id>&k=<token>): people on it open it as theirs (an edit link
     adds a signed-in person); anyone else, guests too, watches or edits it in its live session through the link. */
  const openByLink = async (doc: string, k: string) => {
    try {
      const r = await api<LinkOpen>(`/draft-links/${doc}/open`, { method: 'POST', body: { k } });
      if (r.member) return await openDraft(doc);
      await flush();
      openDoc(r.map as MapDef, { draftId: null, url: `/editor?draft=${doc}&k=${k}` });
      synced.current = null;
      joinCollab({ doc, key: k }, false);
      setLinkInfo({ owner: r.owner, role: r.role === 'editor' ? 'editor' : 'viewer' });
    } catch (e) {
      const msg = (e as Error).message;
      setLinkInfo({ owner: '', role: 'viewer', err: msg, signIn: !me && /sign in/i.test(msg) });
    }
  };
  const stopCollab = () => {
    try { sessionStorage.removeItem('tb.collab.back'); } catch { /* private mode */ }
    collab.current?.close();
    collab.current = null;
    synced.current = null;
    peersRef.current = [];
    setPeers([]);
    setCollabCode(null);
    setCollabChat([]);
    setCollabDoc(null);
    setCollabRole(null);
    setCollabStatus(null);
    setPt(null);
    setPtHere(false);
    setPtKeys(null);
    setLinkInfo(null);
  };
  const leaveCollab = () => {
    stopCollab();
    navigate(draftIdRef.current && me ? `/editor?draft=${draftIdRef.current}` : '/editor', true);
  };
  useEffect(() => () => collab.current?.close(), []);

  /* ---------- layers (editor/layerOps.ts) ---------- */
  /* Edit another layer: the map is the same, the view changes (history holds the map itself, so it carries over). A
     half-made wire keeps its first end, on the layer it was on. */
  const switchLayer = (l: number) => {
    const a = layerRef.current;
    const c = canonNow();
    if (l === a || (l && !c.layers?.[l - 1])) return;
    cancelFloat();
    setSel(null);
    setPicking(null);
    if (linkFrom) setLinkFrom(reView(linkFrom as MapCell, a, l) as P);
    groupRef.current = null;
    layerRef.current = l;
    setLayerState(l);
    defRef.current = swapLayer(c, l);
    setDefState(defRef.current);
    bump();
  };
  /* A change to the layers themselves, made on the map; `to`: the layer to be on after it */
  const layerEdit = (f: (c: MapDef) => MapDef, to = layerRef.current, group?: string) => {
    const c = canonNow(), n = f(c);
    if (n === c) return;
    cancelFloat();
    if (!group || group !== groupRef.current) pushUndo(defRef.current, selRef.current);
    groupRef.current = group ?? null;
    dirty.current = true;
    const l = to && n.layers?.[to - 1] ? to : 0;
    if (l !== layerRef.current) {
      setSel(null);
      setLinkFrom(null);
    }
    layerRef.current = l;
    setLayerState(l);
    defRef.current = swapLayer(n, l);
    setDefState(defRef.current);
    bump();
  };
  const layerActions = {
    onPick: switchLayer,
    onAdd: (kind: 'floor' | 'plane') => {
      const n = (canonNow().layers?.length ?? 0) + 1;
      layerEdit((c) => addLayer(c, kind), n);
      setMsg({ text: kind === 'floor' ? 'New floor. Lay floor where it goes; stairs on the layer below lead up.' : 'New plane. Link a portal to it to get there.' });
    },
    onRename: (i: number, name: string) => layerEdit((c) => setLayerMeta(c, i, { name }), layerRef.current, `layer-name-${i}`),
    onKind: (i: number, kind: 'floor' | 'plane') => layerEdit((c) => setLayerMeta(c, i, { kind })),
    onMove: (i: number, dir: 1 | -1) => {
      const a = layerRef.current;
      layerEdit((c) => moveLayer(c, i, dir), a === i ? i + dir : a === i + dir ? i : a);
    },
    onDelete: async (i: number) => {
      const L = canonNow().layers?.[i - 1];
      if (!L) return;
      const used = L.tiles.some((r) => /[^#]/.test(r));
      if (used && !(await confirmUi(`Delete ${layerLabel(canonNow(), i)} and everything on it?`, { ok: 'Delete', danger: true }))) return;
      const a = layerRef.current;
      layerEdit((c) => deleteLayer(c, i), a === i ? i - 1 : a > i ? a - 1 : a);
    },
  };
  /* Stairs (layerOps.ts stairState): one just placed with no layer above offers to add a floor there, with a landing
     laid at its top; one that comes out in a wall up there offers to open its landing. Both get a mark on the canvas
     and the fix in the inspector. */
  const addFloorAbove = (l: number, x: number, y: number) => {
    const c = canonNow();
    if (!c.layers?.[l] && !canAddLayer(c)) return setMsg({ text: '4 layers at most.', err: true });
    layerEdit((m) => openLanding(m.layers?.[l] ? m : addLayer(m, 'floor'), l, x, y), l + 1);
    setMsg({ text: `${layerLabel(canonNow(), l + 1)} added, with a landing at the top of the stairs. Lay more floor here.` });
  };
  /* (stairs down lead to the layer below) */
  const stairTo = (c: MapDef, l: number, x: number, y: number) => l + (stairOf((l ? c.layers?.[l - 1]?.tiles : c.tiles)?.[y]?.[x])?.to ?? 1);
  const openStairLanding = (l: number, x: number, y: number) => {
    const t = stairTo(canonNow(), l, x, y);
    layerEdit((m) => openLanding(m, l, x, y));
    setMsg({ text: `Landing opened on ${layerLabel(canonNow(), t)}.` });
  };
  const stairWarn = useRef<{ x: number; y: number; down: boolean; state: 'ok' | 'none' | 'shut' }[]>([]);
  const stairSeen = useRef<{ key: string; cells: Set<string> } | null>(null);
  useEffect(() => {
    const c = canonNow(), l = layerRef.current;
    const all = stairsOn(c, l);
    stairWarn.current = all.filter((q) => q.state !== 'ok');
    const key = `${l}`, cells = new Set(all.map((q) => `${q.x},${q.y}`));
    const prev = stairSeen.current;
    stairSeen.current = { key, cells };
    if (!prev || prev.key !== key || !editable) return;
    const s = all.filter((q) => q.state !== 'ok' && !prev.cells.has(`${q.x},${q.y}`)).pop();
    if (!s) return;
    if (s.state === 'none' && s.down) setMsg({ text: 'Stairs down lead to the layer below, so they go on an upper floor.', err: true });
    else if (s.state === 'none') setMsg({ text: 'Stairs lead up to the floor above. Add a floor above?', act: { label: 'Add a floor', run: () => addFloorAbove(l, s.x, s.y) } });
    else setMsg({ text: `These stairs come out in a wall on ${layerLabel(c, l + (s.down ? -1 : 1))}.`, act: { label: 'Open the landing', run: () => openStairLanding(l, s.x, s.y) } });
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [def, layer]);
  /* every change goes out while editing together (held back while reconnecting, then sent on top) */
  useEffect(() => {
    flushLocal();
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [def]);
  /* your selection box goes with your pointer, so the others see what you're working on */
  useEffect(() => {
    const c = collab.current, hv = hoverRef.current;
    if (c && hv) c.cursor(hv[0] + 0.5, hv[1] + 0.5, sel ? [sel.x, sel.y, sel.w, sel.h] : null);
  }, [sel]);
  /* a live invite link session for this map, you its maker (with its invite keys: server/cowork.ts) */
  const startSession = () => {
    const code = newEditCode();
    keepOwnKeys(code, newEditKeys());
    joinCollab({ code }, true);
    navigate(`/editor?collab=${code}`, true);
    return code;
  };
  const invite = async (as: 'edit' | 'view' = 'edit') => {
    const code = collab.current?.code ?? startSession();
    const own = ownKeys(code);
    const url = inviteUrl(code, own ? own[as] : linkKey(code));
    const ok = await navigator.clipboard?.writeText(url).then(() => true, () => false);
    setMsg({ text: ok ? (as === 'view' ? 'Viewer link copied. They watch and can join the playtest.' : 'Invite link copied. Anyone with it can edit this map with you.') : url });
  };
  /* ---------- group playtests (editor/playtest.tsx) ---------- */
  /* the session is up (a new one takes a moment) */
  const sessionReady = () =>
    new Promise<boolean>((done) => {
      const t0 = Date.now();
      const look = () => {
        const c = collab.current;
        if (c?.ready && c.live) return done(true);
        if (!c || Date.now() - t0 > 8000) return done(false);
        setTimeout(look, 100);
      };
      look();
    });
  /* a private room for the session's playtest, from the draft as it is now; inNow: everyone goes in */
  const openPlaytestRoom = async (inNow: boolean) => {
    const c = collab.current;
    if (!c) return;
    const map = canonNow();
    const errs = validateMap(map);
    if (errs.length) {
      openTab('check');
      return setMsg({ text: errs[0], err: true });
    }
    setPtBusy(true);
    try {
      const region = getSettings().region;
      const r = await api<{ code: string }>(`/rooms${region && region !== 'auto' ? `?region=${region}` : ''}`, { method: 'POST', body: { map, playtest: c.code ?? c.doc } });
      if (inNow) ptAsked.current = true;
      c.playtestOpen(r.code, inNow, c.sync?.seq ?? 0);
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
    setPtBusy(false);
  };
  /* Playtest with people: a live session first (a new invite link session if there's none), then its game */
  const startPlaytest = async () => {
    setMenu(null);
    if (!collab.current) startSession();
    setModal('playtest');
    if (!(await sessionReady())) return setMsg({ text: 'Could not start the session. Try again.', err: true });
    const c = collab.current!;
    if (!c.pt && c.role !== 'viewer') await openPlaytestRoom(false);
  };
  const bringIn = () => {
    const c = collab.current;
    if (!c) return;
    if (!c.pt) return void openPlaytestRoom(true);
    ptAsked.current = true;
    c.playtestIn();
    setModal(null);
  };
  /* the draft has changes the game doesn't have yet */
  const ptBehind = !!pt && ((collab.current?.sync?.seq ?? 0) > pt.seq || (collab.current?.sync?.pending.length ?? 0) > 0);
  /* Sharing with people (editor/sharePanel.tsx): the draft goes live first, so the session has it to share. */
  const openPeople = async () => {
    if (!me) return setMsg({ text: 'Sign in to share maps with people.', err: true });
    if (!collabDoc) {
      dirty.current = true;
      await flush();
      if (!draftIdRef.current) return setMsg({ text: 'Could not save the draft. Try again.', err: true });
    }
    setModal('people');
  };
  const saveVersion = async (note = '') => {
    const doc = collabDoc ?? draftIdRef.current;
    if (!doc) return;
    setBusy(true);
    try {
      await api(`/shares/${doc}/versions`, { method: 'POST', body: { map: canonNow(), note } });
      setMsg({ text: 'Version saved.' });
      edSfx.saved();
    } catch (e) {
      roomMsg(e);
    }
    setBusy(false);
  };
  /* ---------- draft history (editor/historyPanel.tsx) ---------- */
  /* a save point with a note, on the account: the draft's versions (a new map is saved as a draft first) */
  const savePoint = async (note: string) => {
    let doc = collabDoc ?? draftIdRef.current;
    if (!doc) {
      dirty.current = true;
      await flush();
      doc = draftIdRef.current;
    }
    if (!doc) return 'Could not save the draft. Try again.';
    try {
      await api(`/shares/${doc}/versions`, { method: 'POST', body: { map: canonNow(), note: note || 'Save point' } });
      edSfx.saved();
      return true as const;
    } catch (e) {
      /* (out of room, or this map's save points full: the panel says which, server/mapRoom.ts) */
      return (e as Error).message;
    }
  };
  /* Restore keeps the map as it is first (never destructive), then puts the snapshot in as one change you can undo
     (in a live session it goes to everyone like any edit). */
  const restoreSnap = async (map: MapDef) => {
    await snapNow('restore', canonNow());
    if (layerRef.current) switchLayer(0);
    commit({ ...defRef.current, ...map, id: defRef.current.id, author: defRef.current.author, source: defRef.current.source });
    setModal(null);
    setMsg({ text: 'Restored. The map before it is in Draft history.' });
  };
  /* Open as new draft: another draft of the same map (it updates the same published map, if yours), named for when */
  const forkSnap = async (map: MapDef, at: number) => {
    const cur = canonNow();
    const when = new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const yours = !collabDoc || collabRole === 'owner';
    const tail = ` (${when})`;
    const copy: MapDef = { ...map, id: yours ? cur.id : 'new', name: `${cur.name.slice(0, Math.max(1, 40 - tail.length)).trimEnd()}${tail}`.slice(0, 40), author: me?.name ?? cur.author };
    if (me) {
      await flush();
      const r = await api<{ draft: { id: string } }>('/drafts', { method: 'POST', body: { map: copy } });
      setModal(null);
      withNewTab(() => openDoc(copy, { draftId: r.draft.id }));
      void loadMine();
    } else {
      setModal(null);
      withNewTab(() => openDoc(copy, { draftId: null, dirty: true }));
    }
    setMsg({ text: `Opened ${copy.name}.` });
  };
  /* someone was added: the draft opens in its live session so their edits and yours meet */
  const goLive = () => {
    const id = draftIdRef.current;
    if (id && !collabDoc) joinDoc(id);
  };
  const saveAdmin = async () => {
    const a = adminEdit;
    if (!a) return;
    const errs = errorsNow();
    if (errs.length) {
      openTab('check');
      return setMsg({ text: `Fix ${errs.length === 1 ? 'one problem' : `${errs.length} problems`} before saving.`, err: true });
    }
    setBusy(true);
    try {
      const map = { ...canon, id: a.id };
      if (a.builtin) await api(`/admin/maps/${encodeURIComponent(a.id)}`, { method: 'PUT', body: { map, note: saveNote } });
      else await api('/maps', { method: 'POST', body: { map, asAdmin: true, note: saveNote } });
      setSaveNote('');
      setAdminEdit({ ...a, edited: true });
      setMsg({ text: 'Saved. New games play this version.' });
      edSfx.saved();
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
    setBusy(false);
  };
  const revertAdmin = async () => {
    const a = adminEdit;
    if (!a?.builtin || !(await confirmUi(`Put ${def.name} back to its original? Your edits to it are dropped.`))) return;
    setBusy(true);
    try {
      const r = await api<{ map: MapDef }>(`/admin/maps/${encodeURIComponent(a.id)}`, { method: 'DELETE' });
      openDoc(r.map, { draftId: null, url: `/editor?admin=${encodeURIComponent(a.id)}`, admin: { ...a, edited: false } });
      setMsg({ text: 'Back to the original.' });
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
    setBusy(false);
  };
  /* editing together: Test with bots is the session's playtest, everyone in */
  const testTogether = async () => bringIn();

  /* ?version=<id> with ?admin= or ?map=: that saved version of the map (mapVersions.ts), or null */
  const versionOf = async (mapId: string) => {
    const v = new URLSearchParams(location.search).get('version');
    if (!v || !/^\d+$/.test(v)) return null;
    const r = await api<{ map: MapDef }>(`/maps/${encodeURIComponent(mapId)}/versions/${v}`);
    return { ...r.map, id: mapId };
  };
  /* first load: ?draft=, ?map= (share links), ?from= (Edit or Remix on the Maps page), ?import=1, ?collab= (invite) */
  const loaded = useRef(false);
  /* the first document is in (the quick start waits for it, so a map opened by link isn't taken for a new one) */
  const [docReady, setDocReady] = useState(false);
  /* what a URL's query opens (the first load, and a map tab opened again: switchTab) */
  const loadQuery = (q: URLSearchParams, done: () => void): void => {
    const draft = q.get('draft'), mapId = q.get('map'), from = q.get('from');
    /* /editor?template=<id>: a new map from a mode's or mini-game's starter (modeTemplates.ts; Try new stuff, Learn) */
    const tpl = q.get('template');
    if (tpl && MODE_TEMPLATE_BY_ID[tpl]) {
      void startTemplate(MODE_TEMPLATE_BY_ID[tpl]);
      done();
      return;
    }
    /* (a mode with no template of its own, editor/templateFor.ts: the chooser's full list) */
    if (tpl) {
      setNewTabState('template');
      setTplMore(true);
      setModal('new');
      done();
      return;
    }
    const adm = q.get('admin');
    
    const co = q.get('collab');
    /* back from "Test together" on a shared draft (Play.tsx sends ?collab=<draft id>) */
    if (co && /^d-[a-z0-9]{6,16}$/.test(co) && me) {
      void loadMine();
      void openDraft(co).catch((e) => setMsg({ text: (e as Error).message, err: true }));
      return;
    }
    if (co && /^[a-z0-9]{6,16}$/.test(co)) {
      /* the maker's tab keeps the session's keys; anyone else's link carries their role's key (?k=) */
      let own = !!ownKeys(co);
      try { own ||= sessionStorage.getItem(`tb.collab.own.${co}`) === '1'; } catch { /* private mode */ }
      void loadMine();
      return joinCollab({ code: co, key: linkKey(co, q.get('k')) }, own);
    }
    /* a draft's link: anyone may open it, signed in or not */
    const linkK = q.get('k');
    if (DRAFT_LINKS_ON && draft && isLinkToken(linkK)) {
      void loadMine();
      void openByLink(draft, linkK).finally(done);
      return;
    }
    (async () => {
      const list = await loadMine();
      try {
        if (draft && me) return await openDraft(draft);
        const id = mapId ?? from;
        if (id) {
          if (list?.maps.some((m) => m.id === id)) {
            /* an older version from the map page's Versions list: open it over the map, ready to Update */
            const v = await versionOf(id);
            if (v) return openDoc(v, { draftId: null, url: `/editor?map=${encodeURIComponent(id)}`, dirty: true });
            return await openOwnMap(id, list);
          }
          /* offline: a map kept on this device (lib/offlineMaps.ts); someone else's opens as a credited copy */
          if (!isOnline()) {
            const kept = await offlineMapDef(id);
            if (!kept) throw new Error('You’re offline. This map opens when you’re back online.');
            if (kept.mine) return openDoc(kept.def, { draftId: id.startsWith('d-') ? id : null, base: kept.updated ?? null });
            return remix(kept.def, id);
          }
          /* (a remix of one saved version: the map page's version picker, server/mapPins.ts) */
          const ver = MAP_PIN_ON && from ? q.get('version') : null;
          const r = await api<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}${ver && /^\d+$/.test(ver) ? `?v=${ver}` : ''}`);
          if (from) return remix(r.map, id);
          return openDoc(r.map, { draftId: null, view: { id, name: r.map.name, author: r.map.author }, url: `/editor?map=${encodeURIComponent(id)}` });
        }
        const imp = q.get('import');
        if (imp) {
          navigate('/editor', true);
          if (imp !== '1' && fortunateId(imp)) {
            setFmInput(imp);
            if (await importFm(imp, q.get('gravity') === '1', { jumps: q.get('jumps'), pads: q.get('pads') })) return;
          } else if (imp !== '1') {
            setFmInput(imp);
            setFmErr('That isn’t a Fortunate Maps link.');
          }
          setNewTab('import');
          setModal('new');
        } else if (draftIdRef.current && me) {
          /* nothing unsaved here: open it from your account, so a shared draft goes back into its live session */
          if (!dirty.current) {
            const ok = await openDraft(draftIdRef.current).then(() => true, () => false);
            if (ok) return;
          }
          navigate(`/editor?draft=${draftIdRef.current}`, true);
        }
      } catch (e) {
        setMsg({ text: (e as Error).message, err: true });
        navigate('/editor', true);
      }
    })().finally(done);
  };
  useEffect(() => {
    if (me === undefined || loaded.current) return;
    loaded.current = true;
    /* several maps at once: ?d= for a map this device doesn't have */
    if (EDITOR_TABS_LIVE && initial.current.missing) {
      setMsg({ text: 'That map isn’t on this device. Here’s a new one.', err: true });
      navigate('/editor', true);
      updateRow({ url: '/editor' });
    }
    loadQuery(new URLSearchParams(location.search), () => setDocReady(true));
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [me]);

  /* signed in now: maps made as a guest on this device move into the account's drafts (the open one saves itself) */
  useEffect(() => {
    if (!me) return;
    /* several maps at once: maps made on this device and never saved to an account (other than the open one, and
       those another tab has open, which save themselves) */
    const docs = EDITOR_TABS_LIVE ? listDocs().filter((r) => !r.draftId && r.k !== docKey.current && !tabsRef.current.some((t) => t.k === r.k) && !live(tabId.current).some((e) => e.k === r.k)).map((r) => ({ r, d: readDoc(r.k) })).filter((x) => x.d && !x.d.synced && !x.d.draftId) : [];
    const list = readGuestMaps();
    if (!list.length && !docs.length) return;
    void (async () => {
      let moved = 0;
      for (const { r, d } of docs) {
        try {
          const res = await api<{ draft: { id: string; updated?: number } }>('/drafts', { method: 'POST', body: { map: d!.def } });
          setDocMeta(r.k, { draftId: res.draft.id, synced: true, base: res.draft.updated ?? null });
          moved++;
        } catch {
          /* it stays on this device and tries again next time */
        }
      }
      const left: MapDef[] = [];
      for (const map of list) {
        try {
          await api('/drafts', { method: 'POST', body: { map } });
          moved++;
        } catch {
          left.push(map);
        }
      }
      try {
        if (left.length) localStorage.setItem(GUEST_KEY, JSON.stringify(left));
        else localStorage.removeItem(GUEST_KEY);
      } catch {
        /* best effort */
      }
      if (moved) {
        setMsg({ text: `Moved ${moved} map${moved === 1 ? '' : 's'} you made as a guest to My maps.` });
        void loadMine();
      }
    })();
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [me?.id]);

  /* ---------- saving: this device always, your account every few seconds ---------- */
  useEffect(() => {
    /* someone else's shared map isn't your device copy */
    if (viewing || floatRef.current || (collabDoc && collabRole !== 'owner') || holdSave.current) return;
    if (EDITOR_TABS_LIVE) {
      if (adminEdit || lockedRef.current || (collabCode && !collabDoc && !ownKeys(collabCode))) return;
      if (!draftId && !dirty.current && !undoStack.current.length && !readDoc(docKeyS)) return;
      writeDoc(docKeyS, canon, { draftId, synced: !dirty.current, base: baseRef.current, okey: offlineKeyRef.current });
      /* a new map gets its address once it's kept, so a reload (or another tab) finds it */
      if (docKeyS === docKey.current && location.pathname === '/editor' && !location.search && !draftId) {
        navigate(`/editor?d=${docKeyS}`, true);
        updateRow({ k: docKeyS, url: `/editor?d=${docKeyS}` });
      }
      return;
    }
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(canon));
      localStorage.setItem(META_KEY, JSON.stringify({ draftId, synced: !dirty.current, base: baseRef.current, okey: offlineKeyRef.current }));
    } catch {
      /* best effort */
    }
  }, [def, draftId, viewing, save, docKeyS]);

  /* a shared draft's session out of room (onNotSaved): this browser's copy follows the edits (a second after the last
     one: a large map is not written on every stroke) until a save goes through */
  useEffect(() => {
    if (!sessionUnsaved.current || !collabDoc) return;
    const t = setTimeout(() => sessionUnsaved.current && keepSessionCopy(collabDoc, canon), 1000);
    return () => clearTimeout(t);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [canon, collabDoc]);

  /* offline mode: keeps this draft's edits on the device until they can be sent (lib/offlineDrafts.ts) */
  const queueHere = () => {
    if (!me) return false;
    const key = queueDraft({ key: draftIdRef.current ?? offlineKeyRef.current, account: me.id, draftId: draftIdRef.current, base: baseRef.current, map: canonNow() });
    if (!key) {
      setSave({ state: 'error', err: 'This device is out of room for offline edits.' });
      return false;
    }
    if (!draftIdRef.current) offlineKeyRef.current = key;
    dirty.current = false;
    setSave({ state: 'offline', at: Date.now() });
    return true;
  };
  /* a sync or a conflict choice finished for the open draft: its id (new for a map started offline or a copy), base,
     and with keep theirs the server's copy in place of the edits */
  useEffect(
    () =>
      onDraftSynced((ev) => {
        const cur = draftIdRef.current ?? offlineKeyRef.current;
        if (!cur || ev.key !== cur) return;
        if (ev.map) {
          openDoc(ev.map, { draftId: ev.draftId, base: ev.updated });
          setMsg({ text: 'Kept the other copy.' });
          return;
        }
        setDraftId(ev.draftId);
        baseRef.current = ev.updated;
        offlineKeyRef.current = null;
        setSave({ state: 'saved', at: Date.now() });
        if (location.pathname === '/editor' && !location.search.includes(`draft=${ev.draftId}`) && !/[?&](map|collab|admin)=/.test(location.search)) {
          navigate(`/editor?draft=${ev.draftId}`, true);
          if (EDITOR_TABS_LIVE) updateRow({ url: `/editor?draft=${ev.draftId}` });
        }
      }),
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
    [],
  );

  const saveNow = async () => {
    /* a shared draft's live session saves it (cowork.ts), whoever edits */
    if (collab.current?.doc) {
      dirty.current = false;
      return;
    }
    if (!me || viewingRef.current || floatRef.current || holdSave.current) return;
    /* another tab edits this map: it saves it */
    if (lockedRef.current) return;
    /* a viewer in a live session only watches: nothing of theirs to save */
    if (collab.current?.code && collab.current.role === 'viewer') {
      dirty.current = false;
      return;
    }
    if (saving.current) await saving.current;
    if (!dirty.current) return;
    /* offline, or earlier offline edits of this draft still waiting to sync: they go in the queue, in order */
    if (!isOnline() || queuedDraft(draftIdRef.current ?? offlineKeyRef.current)) {
      queueHere();
      return;
    }
    const run = (async () => {
      dirty.current = false;
      setSave((s) => ({ ...s, state: 'saving' }));
      const body = { map: canonNow() };
      try {
        let id = draftIdRef.current;
        if (id) {
          try {
            const r = await api<{ draft?: { updated?: number } }>(`/drafts/${id}`, { method: 'PUT', body });
            baseRef.current = r.draft?.updated ?? baseRef.current;
          } catch (e) {
            if (!/No such draft/.test((e as Error).message)) throw e;
            id = null;
          }
        }
        if (!id) {
          const r = await api<{ draft: { id: string; updated?: number } }>('/drafts', { method: 'POST', body });
          baseRef.current = r.draft.updated ?? null;
          setDraftId(r.draft.id);
          if (!viewingRef.current && location.pathname === '/editor' && !location.search.includes('map=') && !location.search.includes('collab=') && !location.search.includes('admin=')) {
            navigate(`/editor?draft=${r.draft.id}`, true);
            if (EDITOR_TABS_LIVE) updateRow({ url: `/editor?draft=${r.draft.id}` });
          }
        }
        setSave({ state: 'saved', at: Date.now() });
        /* a kept copy opened here is in the draft now */
        if (openedCopy.current?.doc === draftIdRef.current) dropOpened(body.map);
      } catch (e) {
        dirty.current = true;
        if (isNetworkError(e)) {
          if (e instanceof TypeError) noteNoAnswer();
          if (queueHere()) return;
        }
        /* out of room: said once, plainly, and autosave stops asking for a while (the edits stay here) */
        if ((e as { data?: { room?: unknown } }).data?.room) {
          if (Date.now() >= roomWait.current) roomMsg(e);
          roomWait.current = Date.now() + ROOM_WAIT_MS;
        }
        setSave({ state: 'error', err: (e as Error).message });
      }
    })();
    saving.current = run;
    await run;
    saving.current = null;
  };
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;
  function roomMsg(e: unknown) {
    const d = (e as { data?: { room?: { use?: unknown }; versions?: unknown } }).data;
    const text = (e as Error).message;
    if (d?.room?.use) setMsg({ text, err: true, act: { label: 'See what uses it', run: () => setModal('room') } });
    else if (d?.versions && histKey) setMsg({ text, err: true, act: { label: 'Draft history', run: () => setModal('history') } });
    else setMsg({ text, err: true });
  }
  const flush = async () => {
    await saveRef.current();
  };
  useEffect(() => {
    const t = setInterval(() => {
      if (Date.now() >= roomWait.current) void saveRef.current();
    }, AUTOSAVE_MS);
    return () => clearInterval(t);
  }, []);
  /* leaving the page: one last save without asking anything */
  useEffect(() => {
    const onHide = () => {
      if (!me || !dirty.current || viewingRef.current || floatRef.current || collab.current?.doc || lockedRef.current || holdSave.current) return;
      const body = JSON.stringify({ map: canonNow() });
      if (body.length > 60_000) return;
      const id = draftIdRef.current;
      /* only updates: a new draft made here could be made twice if the next visit saves it too */
      if (!id) return;
      /* offline, or offline edits still waiting: the queue sends them (carefully) next visit */
      if (!isOnline() || queuedDraft(id)) {
        queueHere();
        return;
      }
      void fetch(`/api/drafts/${id}`, { method: 'PUT', body, headers: { 'content-type': 'application/json' }, keepalive: true, credentials: 'same-origin' }).catch(() => {});
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      void saveRef.current();
    };
  }, [me]);

  /* ---------- several maps at once: map tabs, other browser tabs (editor/docs.ts, editor/mapTabs.tsx) ---------- */
  const snapshot = (): TabMem => ({
    canon: canonNow(), undo: undoStack.current, redo: redoStack.current, draftId: draftIdRef.current, base: baseRef.current, okey: offlineKeyRef.current,
    dirty: dirty.current, viewing: viewingRef.current, admin: adminEdit, layer: layerRef.current, sel: selRef.current, view: { ...view.current },
    key: docKey.current, url: location.pathname + location.search, at: Date.now(), live: !!collab.current, save,
  });
  /* a hidden tab shown again as it was; `fresher`: its device copy changed meanwhile (another browser tab edited it),
     which it shows instead, with a fresh history */
  const restoreMem = (m: TabMem, fresher: LocalDoc | null) => {
    cancelFloat();
    baseRef.current = fresher ? fresher.base : m.base;
    offlineKeyRef.current = fresher ? fresher.okey : m.okey;
    setAdminEdit(m.admin);
    undoStack.current = fresher ? [] : m.undo;
    redoStack.current = fresher ? [] : m.redo;
    groupRef.current = null;
    dirty.current = fresher ? !fresher.synced : m.dirty;
    setDraftId(fresher ? fresher.draftId : m.draftId);
    setViewing(m.viewing);
    setSel(fresher ? null : m.sel);
    setLinkFrom(null);
    setPicking(null);
    setSave(m.save);
    const c = fresher ? fresher.def : m.canon;
    /* (Classic mode as a map opens: the choice, or all pieces for a map with some the classic game doesn't) */
    const cm = classicModeFor(c);
    setClassicModeState(cm);
    if (cm) setToolState((t) => (CLASSIC_TOOLS.has(t) ? t : 'pointer'));
    const l = !cm && m.layer && c.layers?.[m.layer - 1] ? m.layer : 0;
    layerRef.current = l;
    setLayerState(l);
    defRef.current = swapLayer(c, l);
    setDefState(defRef.current);
    setDocKey(m.key);
    fitPending.current = false;
    setView(m.view.s, m.view.x, m.view.y);
    navigate(m.url, true);
    updateRow({ k: m.viewing || m.admin ? null : m.key, url: m.url, name: c.name || 'Untitled' });
    bump();
  };
  /* a new tab after the shown one; the shown one's state is kept */
  const pushTabRow = () => {
    const cur = activeTidRef.current, l = tabsRef.current;
    if (l.some((t) => t.tid === cur)) tabMem.current.set(cur, snapshot());
    const row: TabRow = { tid: newTid(), k: null, url: '/editor', name: 'Untitled' };
    const i = l.findIndex((t) => t.tid === cur);
    setTabs([...l.slice(0, i + 1), row, ...l.slice(i + 1)]);
    setActive(row.tid);
  };
  /* a map nobody has touched yet is replaced rather than given a tab of its own */
  const untouched = () => !draftIdRef.current && !dirty.current && !undoStack.current.length && !viewingRef.current && !adminEdit && !collab.current && !readDoc(docKey.current);
  const withNewTab = <T,>(f: () => T): T => {
    if (!EDITOR_TABS_LIVE) return f();
    pendingTab.current = !untouched();
    try {
      const r = f();
      if (r instanceof Promise) return r.finally(() => { pendingTab.current = false; }) as T;
      pendingTab.current = false;
      return r;
    } catch (e) {
      pendingTab.current = false;
      throw e;
    }
  };
  /* the map tab holding an account draft, if one does */
  const tabOfDraft = (id: string) => {
    const k = docForDraft(id);
    return tabsRef.current.find((t) => (k && t.k === k) || t.url === `/editor?draft=${id}`) ?? null;
  };
  /* a tab's map, shown: as it was if it was shown before here, else from this device or its address */
  const openRow = async (row: TabRow) => {
    const m = tabMem.current.get(row.tid);
    if (m && !m.live) {
      const d = m.key ? readDoc(m.key) : null;
      return restoreMem(m, d && !m.viewing && !m.admin && d.at > m.at + 50 ? d : null);
    }
    const d = row.k ? readDoc(row.k) : null;
    if (d) {
      openDoc(d.def, { draftId: d.draftId, base: d.base, dirty: !d.synced, key: row.k! });
      if (me && d.draftId && d.synced) await openDraft(d.draftId).catch(() => {});
      return;
    }
    const q = new URLSearchParams(row.url.split('?')[1] ?? '');
    /* (a new map in its place first: an address that opens nothing, like a draft while signed out, never shows the
       last tab's map under this tab) */
    openDoc(blankMap(36, 22), { draftId: null, key: row.k ?? undefined, ...(q.toString() && !q.get('d') ? { url: row.url } : {}) });
    if (!q.toString() || q.get('d')) return;
    await new Promise<void>((done) => loadQuery(q, done));
  };
  const switchTab = async (tid: string) => {
    if (tid === activeTidRef.current || switching.current) return;
    const row = tabsRef.current.find((t) => t.tid === tid);
    if (!row) return;
    if (playing) return setMsg({ text: 'Back to the editor first (E).' });
    switching.current = true;
    try {
      cancelFloat();
      await flush();
      const cur = activeTidRef.current;
      if (tabsRef.current.some((t) => t.tid === cur)) tabMem.current.set(cur, snapshot());
      if (collab.current) stopCollab();
      setActive(tid);
      await openRow(row);
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    } finally {
      switching.current = false;
    }
  };
  /* (gone: a map just deleted, nothing of it to save) */
  const closeTab = async (tid: string, gone = false) => {
    const l = tabsRef.current, i = l.findIndex((t) => t.tid === tid);
    if (i < 0) return;
    if (tid !== activeTidRef.current) {
      tabMem.current.delete(tid);
      return setTabs(l.filter((t) => t.tid !== tid));
    }
    if (playing) return setMsg({ text: 'Back to the editor first (E).' });
    cancelFloat();
    if (!gone) await flush();
    if (collab.current) stopCollab();
    tabMem.current.delete(tid);
    const rest = tabsRef.current.filter((t) => t.tid !== tid);
    if (!rest.length) {
      /* (an empty map, no wall border: nothing of it is kept until something is made or painted) */
      const row: TabRow = { tid: newTid(), k: null, url: '/editor', name: 'Untitled' };
      setTabs([row]);
      setActive(row.tid);
      openDoc(emptyMap(36, 22), { draftId: null });
      setNewTab('template');
      setModal('new');
      return;
    }
    setTabs(rest);
    const next = rest[Math.min(i, rest.length - 1)];
    setActive(next.tid);
    await openRow(next);
  };
  /* the map moves to a window of its own (and edits there); this one lets go of it first */
  const openWindow = async (tid: string) => {
    const row = tabsRef.current.find((t) => t.tid === tid);
    if (!row) return;
    const here = tid === activeTidRef.current;
    let url = here ? location.pathname + location.search : tabMem.current.get(tid)?.url ?? row.url;
    if (here) {
      cancelFloat();
      if (!viewingRef.current && !adminEdit && !lockedRef.current && !collab.current) {
        writeDoc(docKey.current, canonNow(), { draftId: draftIdRef.current, synced: !dirty.current, base: baseRef.current, okey: offlineKeyRef.current });
        if (!draftIdRef.current) url = `/editor?d=${docKey.current}`;
      }
      liveK.current = null;
      writeLive(tabId.current, { k: null, edit: false, since: 0 });
    }
    window.open(url, '_blank', 'noopener');
    if (here) await flush();
    await closeTab(tid);
  };
  /* (the New dialog's map gets a tab of its own: startNew) */
  const tabNew = () => { setNewTab('template'); setModal('new'); };
  const tabRecent = (k: string) => {
    const t = tabsRef.current.find((x) => x.k === k);
    if (t) return void switchTab(t.tid);
    const d = readDoc(k);
    if (!d) return setMsg({ text: 'That map isn’t on this device any more.', err: true });
    void flush().then(() => {
      withNewTab(() => openDoc(d.def, { draftId: d.draftId, base: d.base, dirty: !d.synced, key: k }));
      if (me && d.draftId && d.synced) void openDraft(d.draftId).catch(() => {});
    });
  };
  /* development builds: the open map and its tabs, for browser test scripts (scripts/editor-tabs-e2e.mjs) */
  if (import.meta.env.DEV && typeof window !== 'undefined') Object.assign(window as object, {
    __tbEditor: {
      canon: () => canonNow(),
      commitCanon: (c: MapDef) => commit(swapLayer(c, layerRef.current)),
      undoLen: () => undoStack.current.length,
      tabs: () => tabsRef.current.map((t) => ({ ...t, on: t.tid === activeTidRef.current })),
      key: () => docKey.current,
      locked: () => lockedRef.current,
      floating: () => !!floatRef.current,
      select: (r: Rect | null) => setSel(r),
    },
  });
  /* this browser tab's map tabs, kept for a reload */
  useEffect(() => {
    if (EDITOR_TABS_LIVE) writeSession(tabs, activeTid);
  }, [tabs, activeTid]);
  /* the shown tab's name follows the map's */
  useEffect(() => {
    if (EDITOR_TABS_LIVE) updateRow({ name: canon.name || 'Untitled' });
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [canon.name, activeTid]);

  /* Who edits which map: this tab says what it shows; a map another tab edits opens read-only here and follows it. */
  const claimDoc = (k: string | null) => {
    liveK.current = k;
    liveSince.current = Date.now();
    if (!k) {
      writeLive(tabId.current, { k: null, edit: false, since: 0 });
      if (lockedRef.current) setLocked(false);
      return;
    }
    const other = editorOf(k, tabId.current);
    if (other) {
      cancelFloat();
      setLocked(true);
    } else if (lockedRef.current) setLocked(false);
    writeLive(tabId.current, { k, edit: !other, since: liveSince.current });
  };
  /* the device copy as the editing tab left it, shown here */
  const followDoc = () => {
    const k = liveK.current, d = k ? readDoc(k) : null;
    if (!d) return;
    undoStack.current = [];
    redoStack.current = [];
    groupRef.current = null;
    setDraftId(d.draftId);
    baseRef.current = d.base;
    offlineKeyRef.current = d.okey;
    dirty.current = !d.synced;
    setCanon(d.def);
    bump();
  };
  const stepBack = () => {
    cancelFloat();
    void saveRef.current();
    setLocked(true);
    writeLive(tabId.current, { k: liveK.current, edit: false, since: liveSince.current });
    setMsg({ text: 'This map is being edited in another tab. It only shows here now.' });
  };
  const takeOver = (auto: boolean) => {
    const k = liveK.current;
    if (!k) return;
    followDoc();
    liveSince.current = Date.now();
    setLocked(false);
    writeLive(tabId.current, { k, edit: true, since: liveSince.current });
    setMsg({ text: auto ? 'The other tab let go of this map. You can edit it here.' : 'Editing here. The other tab only shows it now.' });
  };
  const liveFns = useRef({ stepBack, takeOver, followDoc });
  liveFns.current = { stepBack, takeOver, followDoc };
  const presKey = EDITOR_TABS_LIVE && !viewing && !adminEdit && !collabCode ? docKeyS : null;
  useEffect(() => {
    if (EDITOR_TABS_LIVE) claimDoc(presKey);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [presKey]);
  useEffect(() => {
    if (!EDITOR_TABS_LIVE) return;
    const beat = () => {
      const k = liveK.current;
      /* (an editing tab that vanished without a word: its entry went stale) */
      if (k && lockedRef.current && !editorOf(k, tabId.current)) return liveFns.current.takeOver(true);
      writeLive(tabId.current, { k, edit: !!k && !lockedRef.current, since: liveSince.current });
    };
    const t = setInterval(beat, LIVE_BEAT);
    const onStorage = (e: StorageEvent) => {
      const k = liveK.current;
      if (!k || !e.key) return;
      if (e.key.startsWith(LIVE_PREFIX)) {
        const other = editorOf(k, tabId.current);
        if (!lockedRef.current && other && other.since > liveSince.current) liveFns.current.stepBack();
        else if (lockedRef.current && !other) liveFns.current.takeOver(true);
      } else if (e.key === DOC_PREFIX + k && lockedRef.current) liveFns.current.followDoc();
    };
    const bye = () => clearLive(tabId.current);
    window.addEventListener('storage', onStorage);
    window.addEventListener('pagehide', bye);
    return () => {
      clearInterval(t);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', bye);
      bye();
    };
  }, []);

  /* ---------- floating clips: paste, stamps and moves ---------- */
  const syncFloat = () => {
    const f = floatRef.current;
    setFloating(f ? f.kind : null);
    if (f) setDef(carried(f, place(f.base, f.clip, f.x, f.y, f.kind === 'paste' ? sym : 'none', layerRef.current)));
  };
  const carried = (f: Float, d: MapDef) => (f.carry && f.from ? moveCarry(d, f.carry, f.x - f.from[0], f.y - f.from[1]) : d);
  const cancelFloat = () => {
    const f = floatRef.current;
    if (!f) return;
    floatRef.current = null;
    setDef(f.orig);
    setSel(f.sel);
    setFloating(null);
  };
  const dropFloat = (keep: boolean) => {
    const f = floatRef.current;
    if (!f) return;
    const full = placeFull(f.base, f.clip, f.x, f.y, f.kind === 'paste' ? sym : 'none', layerRef.current);
    const placed = carried(f, full.def);
    floatRef.current = null;
    commitFrom(f.orig, placed, f.sel);
    if (full.skipped.length) setMsg({ text: `Left out: ${full.skipped.join(', ')}.`, err: true });
    edSfx.drop();
    if (f.kind === 'paste') stampPlaced();
    const r = (f.masked && selOf(clipCells(f.clip).map((c): P => [f.x + c[0], f.y + c[1]]))) || { x: f.x, y: f.y, w: f.clip.w, h: f.clip.h };
    setSel(r);
    if (keep) {
      floatRef.current = { ...f, orig: placed, base: placed, sel: r, dropped: [f.x, f.y] };
      syncFloat();
    } else setFloating(null);
  };
  const startPaste = (c: Clip | null) => {
    if (!editable) return;
    if (!c) return setMsg({ text: 'Nothing to paste yet. Select an area and copy it first.' });
    /* draft history: the map before the paste */
    void snapNow('paste', canonNow());
    stampPicked(c);
    cancelFloat();
    /* copy and fill: an area picked that's bigger than the copy is filled with it, repeated; the filled area stays
       picked, and the next click picks again */
    const area = selRef.current;
    if (area && area !== autoSel.current && area.w >= c.w && area.h >= c.h && (area.w > c.w || area.h > c.h)) {
      const { clip: fc, dropped } = fillClip(c, area.w, area.h, area.cells);
      const full = placeFull(defRef.current, fc, area.x, area.y, sym, layerRef.current);
      commit(full.def);
      setToolState('pointer');
      setSel(area);
      edSfx.drop();
      stampPlaced();
      const n = Math.ceil(area.w / c.w) * Math.ceil(area.h / c.h);
      setMsg({ text: `Filled ${area.cells ? `${area.cells.length} tiles` : `${area.w}×${area.h}`} with ${n} copies.${dropped ? ' Curved walls and objects don’t repeat.' : ''}`, err: dropped });
      return;
    }
    const p = hoverRef.current ?? viewCenter();
    floatRef.current = { kind: 'paste', orig: defRef.current, base: defRef.current, clip: c, x: p[0] - (c.w >> 1), y: p[1] - (c.h >> 1), grab: [c.w >> 1, c.h >> 1], sel: selRef.current };
    setToolState('pointer');
    setSel(null);
    syncFloat();
    if (EDITOR_TABS_LIVE) pasteNotes(c);
  };
  /* from another map: gravity-only pieces into a top-down map, heights into a map without terrain */
  const pasteNotes = (c: Clip) => {
    const d = defRef.current;
    const g = c.tiles.reduce((n, r) => n + [...r].filter((ch) => GRAVITY_PIECE_CHARS.includes(ch) || ch === 'c').length, 0) + moreGravityCount(c.more);
    if (g && !d.gravity) setMsg({ text: `${g === 1 ? 'One piece' : `${g} pieces`} here only work${g === 1 ? 's' : ''} with gravity on.`, act: { label: 'Turn gravity on', run: () => { const f = floatRef.current; if (f) { f.orig = { ...f.orig, gravity: 11 }; f.base = { ...f.base, gravity: 11 }; syncFloat(); } else commit({ ...defRef.current, gravity: 11 }); } } });
    else if (c.more?.terrain && (d.gravity || d.layers?.length)) setMsg({ text: d.gravity ? 'Heights stay out: terrain is for top-down maps.' : 'Heights stay out: terrain is for maps with one layer.' });
  };
  const viewCenter = (): P => {
    const el = wrapRef.current!;
    const v = view.current;
    return [Math.floor((el.clientWidth / 2 - v.x) / v.s), Math.floor((el.clientHeight / 2 - v.y) / v.s)];
  };

  /* ---------- selection commands ---------- */
  /* the last copy, for the system clipboard's copy and cut events (several maps at once) */
  const sysClip = useRef<{ clip: Clip; at: number } | null>(null);
  const pasteWait = useRef(0);
  /* when Ctrl/⌘ V reached the map (a tool with its own paste, like Draw wall's, keeps the event to itself) */
  const pasteArmed = useRef(0);
  /* ---------- what a selection takes (editor/selFilter.ts, editor/carry.ts) ----------
     The Select tool's "Select:" filter (this visit only), and the lift every selection action goes through: the tiles
     the filter keeps (by kind), and whatever off-grid thing touches a picked cell (contraptions, objects, tracks, drawn
     walls...). Without Floors, what's cleared leaves the floor (a wall leaves floor in a floored area, erase.ts
     keepEmpty); with Floors, empty space (open air on a stacked floor). */
  const [selFilter, setSelFilterState] = useState<SelFilter>(SEL_DEFAULT);
  const [selPickOpen, setSelPickOpen] = useState(false);
  const selFilterRef = useRef(selFilter);
  selFilterRef.current = selFilter;
  const setSelFilter = (f: SelFilter) => {
    selFilterRef.current = f;
    setSelFilterState(f);
    requestDraw();
  };
  /* the cells and the off-grid things a selection takes now */
  const selTakes = (d: MapDef, r: Rect) => {
    const f = selFilterRef.current;
    return { r2: filterSel(d, r, f), carry: filterCarry(carryIn(d, r, layerRef.current), f) };
  };
  /* open air on a stacked floor (what its removed floor becomes), else none: empty space */
  const airNow = () => { const l = layerRef.current; return l && layerKind(canonNow(), l) === 'floor' ? '#' : undefined; };
  const liftNow = (d: MapDef, r: Rect, keepOutside: boolean) => liftSel(d, r, selFilterRef.current, layerRef.current, airNow(), keepOutside);
  /* links with one end in the selection and the other outside (a copy leaves them out; a move keeps them) */
  const outsideLinks = (d: MapDef, r2: Rect, carry: Carry | null) => {
    const ins = (p: P) => !(p as MapCell)[2] && inSel(p, r2);
    let n = 0;
    for (const l of d.links ?? []) for (const t of l.targets) if (ins(l.button) !== ins(t)) n++;
    for (const [a, b] of [...(d.portals ?? []), ...(d.oneWay ?? [])]) if (ins(a) !== ins(b)) n++;
    for (const q of d.contraptions ?? []) if (carry?.cts.includes(q.id) && q.wire && !ins([q.wire[0], q.wire[1]])) n++;
    return n;
  };
  /* turned, flipped or nudged in place: the off-grid things it holds move with it (editor/turnSel.ts) */
  const moveHeld = (d: MapDef, carry: Carry | null, r2: Rect, t: Turn | null, nx: number, ny: number, dx = 0, dy = 0) => moveHeldIn(d, carry, r2, t, nx, ny, layerRef.current, dx, dy);
  /* what the current selection holds, kept until the map, the selection or the filter changes (drawn every frame) */
  const heldMemo = useRef<{ d: MapDef; r: Rect; f: SelFilter; l: number; c: Carry | null } | null>(null);
  const heldNow = (d: MapDef, r: Rect) => {
    const m = heldMemo.current, f = selFilterRef.current, l = layerRef.current;
    if (m && m.d === d && m.r === r && m.f === f && m.l === l) return m.c;
    const c = selTakes(d, r).carry;
    heldMemo.current = { d, r, f, l, c };
    return c;
  };
  /* fromKey: Ctrl/⌘ C or X, whose own copy event puts it on the system clipboard */
  const copy = (cut = false, fromKey = false) => {
    const r = selRef.current;
    if (!r) return setMsg({ text: 'Select something first.' });
    const { clip: c, rest, r2, carry } = liftNow(defRef.current, r, false);
    const said = selSummary(defRef.current, r2, carry), out = outsideLinks(defRef.current, r2, carry);
    if (!clipCells(c).length && !c.more) return setMsg({ text: `Nothing to ${cut ? 'cut' : 'copy'}: the Select filter takes ${filterText(selFilterRef.current)}.` });
    const own = ownClip(c);
    setClip(own);
    if (EDITOR_TABS_LIVE) {
      sysClip.current = { clip: own, at: Date.now() };
      if (!fromKey) void navigator.clipboard?.writeText(clipText(own)).catch(() => {});
    }
    try {
      localStorage.setItem(CLIP_KEY, JSON.stringify(own));
    } catch {
      /* too big for storage: it still pastes in this tab */
    }
    /* history: newest first, the same copy only once, very big ones not kept */
    const key = JSON.stringify(own);
    if (key.length < 200_000) {
      const next = [{ clip: own, at: Date.now() }, ...readClipHistory().filter((e) => JSON.stringify(e.clip) !== key)].slice(0, CLIP_HISTORY_MAX);
      writeClipHistory(next);
      setClipHistory(next);
    }
    if (cut) commit(rest);
    setMsg({ text: `${cut ? 'Cut' : 'Copied'} ${said}${out ? `; ${out} link${out === 1 ? '' : 's'} to outside left out` : ''}. Ctrl+V pastes, here or in another map.` });
  };
  /* Delete: what the filter takes goes, off-grid things touching the box too; when it takes nothing, the floor
     (editor/selDelete.ts). Shift+Delete clears everything in the area. One undo step each. */
  const erase = () => {
    const r = selRef.current;
    if (!r) return;
    const d = defRef.current, { next, step } = deleteSel(d, r, selFilterRef.current, layerRef.current, airNow());
    if (step === 'none') return setMsg({ text: 'Nothing to delete here. Shift+Delete clears the area.' });
    commit(next);
    if (step === 'floor') setMsg({ text: 'Deleted the floor.' });
    else if (!selFilterRef.current.floors && delPreview(next, r, selFilterRef.current, null, airNow()).floor) setMsg({ text: 'Deleted. Delete again to remove the floor.' });
    edSfx.erase();
  };
  const clearArea = () => {
    const r = selRef.current;
    if (!r) return;
    const d = defRef.current, next = clearSel(d, r, layerRef.current, airNow());
    if (sameMap(d, next)) return setMsg({ text: 'Already empty.' });
    commit(next);
    setMsg({ text: `Cleared ${selCells(r).length} tiles to empty.` });
    edSfx.erase();
  };
  const fillFloor = () => {
    const r = selRef.current;
    if (!r) return;
    const d = defRef.current, next = fillFloorSel(d, r, airNow());
    if (next === d) return setMsg({ text: 'No empty space here to fill.' });
    commit(next);
    edSfx.drop();
  };
  /* Turn (R, Shift+R, H, Y): the selection as one piece; Turn each in place (Alt+R, Alt+Shift+R): every picked tile
     on its own cell (editor/turnSel.ts). Turns one after another remember the first map and the point they turn
     around, so four turns give back the same map. */
  const turnRun = useRef<TurnRun | null>(null);
  const turnCtx = (): TurnCtx => ({ filter: selFilterRef.current, layer: layerRef.current, air: airNow() });
  const turn = (t: Turn) => {
    const f = floatRef.current;
    if (f) {
      const c = turnClip(f.clip, t);
      const cx = f.x + f.clip.w / 2, cy = f.y + f.clip.h / 2;
      floatRef.current = { ...f, clip: c, x: Math.round(cx - c.w / 2), y: Math.round(cy - c.h / 2), grab: [c.w >> 1, c.h >> 1] };
      return syncFloat();
    }
    const r = selRef.current;
    if (!r) return setMsg({ text: 'Select an area to turn or flip it.' });
    const o = turnSel(defRef.current, r, t, turnCtx(), turnRun.current);
    commit(o.def);
    turnRun.current = o.run;
    setSel(o.sel);
  };
  const turnEach = (t: Turn) => {
    const f = floatRef.current;
    if (f) {
      floatRef.current = { ...f, clip: turnEachClip(f.clip, t) };
      return syncFloat();
    }
    const r = selRef.current;
    if (!r) return setMsg({ text: 'Select an area to turn or flip it.' });
    const o = turnEachSel(defRef.current, r, t, turnCtx(), turnRun.current);
    commit(o.def);
    turnRun.current = o.run;
  };
  const nudge = (dx: number, dy: number) => {
    const f = floatRef.current;
    if (f) {
      floatRef.current = { ...f, x: f.x + dx, y: f.y + dy };
      return syncFloat();
    }
    const r = selRef.current;
    if (!r) return false;
    const { clip: c, rest, r2, carry } = liftNow(defRef.current, r, true);
    commit(moveHeld(place(rest, c, r.x + dx, r.y + dy), carry, r2, null, 0, 0, dx, dy), 'nudge');
    setSel({ ...r, x: r.x + dx, y: r.y + dy });
    return true;
  };

  /* Ctrl/Cmd+D: a copy of what's picked right beside it (right, else below, left or above), picked so it can be moved
     or duplicated again */
  const duplicateSel = () => {
    const r = selRef.current;
    if (!editable) return;
    if (!r) return setMsg({ text: 'Select something to duplicate.' });
    const d = defRef.current, { w: mw, h: mh } = mapSize(d);
    const c = ownClip(liftNow(d, r, false).clip);
    if (!clipCells(c).length && !c.more) return setMsg({ text: `Nothing to duplicate: the Select filter takes ${filterText(selFilterRef.current)}.` });
    const spots: P[] = [[r.x + r.w, r.y], [r.x, r.y + r.h], [r.x - r.w, r.y], [r.x, r.y - r.h]];
    const to = spots.find(([x, y]) => x >= 0 && y >= 0 && x + r.w <= mw && y + r.h <= mh) ?? [Math.min(mw - r.w, r.x + 1), Math.min(mh - r.h, r.y + 1)];
    cancelFloat();
    commit(place(d, c, to[0], to[1], 'none', layerRef.current));
    setSel((r.cells && selOf(clipCells(c).map((q): P => [to[0] + q[0], to[1] + q[1]]))) || { x: to[0], y: to[1], w: r.w, h: r.h });
    edSfx.drop();
  };

  /* ---------- undo / redo ---------- */
  /* Undo and redo put back the map and how the editor showed it: the selection box, and the map's spot on screen. */
  const restore = (n: Hist, other: React.MutableRefObject<Hist[]>, dir: 1 | -1, quiet = false) => {
    other.current.push({ def: canonNow(), sel: selRef.current, shift: n.shift, at: n.at });
    groupRef.current = null;
    dirty.current = true;
    holdSave.current = false;
    /* undoing a resize moves the content back: the session hears which way (shared/mapOps.ts) */
    if (n.shift) addShift(-dir * n.shift[0], -dir * n.shift[1]);
    setCanon(n.def);
    setSel(n.sel);
    setPicking(null);
    if (n.shift) {
      const v = view.current;
      setView(v.s, v.x + dir * n.shift[0] * v.s, v.y + dir * n.shift[1] * v.s);
    }
    /* a half-made link or portal pair stays only while its tile is still there */
    if (linkFrom) {
      const c = layerTiles(defRef.current, (linkFrom as MapCell)[2] ?? 0)[linkFrom[1]]?.[linkFrom[0]];
      if (c !== 'p' && c !== 'x' && c !== '-') setLinkFrom(null);
    }
    if (quiet) { /* a jump in the History list sounds once */ } else if (dir === 1) edSfx.undo();
    else edSfx.redo();
    bump();
  };
  /* the History list: back or forward to step k (0 = the oldest kept, undo length = now) */
  const jumpHistory = (k: number) => {
    if (floatRef.current) cancelFloat();
    if (!editable) return;
    const u = undoStack.current.length;
    if (k === u) return;
    for (let i = 0; i < Math.abs(k - u); i++) {
      const n = (k < u ? undoStack : redoStack).current.pop();
      if (!n) break;
      restore(n, k < u ? redoStack : undoStack, k < u ? 1 : -1, true);
    }
    if (k < u) edSfx.undo();
    else edSfx.redo();
  };
  const undo = () => {
    if (floatRef.current) return cancelFloat();
    if (!editable) return;
    const n = undoStack.current.pop();
    if (n) restore(n, redoStack, 1);
  };
  const redo = () => {
    if (floatRef.current || !editable) return;
    const n = redoStack.current.pop();
    if (n) restore(n, undoStack, -1);
  };

  /* ---------- pointer input ---------- */
  const action = useRef<Action | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; mx: number; my: number; v: { s: number; x: number; y: number } } | null>(null);
  const space = useRef(false);
  const strokeN = useRef(0);
  /* the painter (PAINTER): the kind last picked and Draw's brush size, remembered on this device */
  /* (after: Select after painting, on unless turned off) */
  const [painter, setPainterState] = useState<{ kind: PaintTool; size: PaintSize; after: boolean }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PAINTER_KEY) ?? 'null');
      if (v && (PAINT_TOOLS as readonly string[]).includes(v.kind)) return { kind: v.kind, size: (PAINT_SIZES as readonly number[]).includes(v.size) ? v.size : 1, after: v.after !== false };
    } catch { /* storage off */ }
    return { kind: 'paint', size: 1, after: true };
  });
  const painterRef = useRef(painter);
  painterRef.current = painter;
  const setPainter = (v: typeof painter) => {
    painterRef.current = v;
    setPainterState(v);
    try { localStorage.setItem(PAINTER_KEY, JSON.stringify(v)); } catch { /* this visit only */ }
    requestDraw();
  };
  /* the painters the piece on the brush takes: one at a time for single pieces and curved pieces, Draw and Fill for a
     wall style, all for the rest; Draw's size only when all apply */
  const paintKinds = (): ReadonlySet<PaintTool> => (ONE_AT_A_TIME.has(tile) || wallBrush?.k === 'shape' ? new Set<PaintTool>(['paint']) : wallBrush ? new Set<PaintTool>(['paint', 'fill']) : new Set(PAINT_TOOLS));
  /* the tool a press uses: a painter the piece doesn't take paints one at a time (Draw); the rest as they are */
  const paintAs = (t: Tool): Tool => (isPaintTool(t) && !paintKinds().has(t) ? 'paint' : t);
  const brushN = (): number => (paintKinds().size === PAINT_TOOLS.length ? painterRef.current.size : 1);
  /* the Eraser's brush (editor/erase.ts), remembered on this device */
  const [eraser, setEraserState] = useState<{ size: EraseSize; shape: BrushShape; cad: 'whole' | 'cut' }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('tb.editor.eraser') ?? 'null');
      if (v && (ERASE_SIZES as readonly number[]).includes(v.size)) return { size: v.size, shape: v.shape === 'round' ? 'round' : 'square', cad: v.cad === 'cut' ? 'cut' : 'whole' };
    } catch { /* storage off */ }
    return { size: 1, shape: 'square', cad: 'whole' };
  });
  const eraserRef = useRef(eraser);
  eraserRef.current = eraser;
  const setEraser = (v: typeof eraser) => {
    eraserRef.current = v;
    setEraserState(v);
    try { localStorage.setItem('tb.editor.eraser', JSON.stringify(v)); } catch { /* storage off */ }
    requestDraw();
  };
  /* the kinds the Eraser may touch: all, unless the View panel locks some or solos one (it sets this) */
  const eraseKinds = useRef<ReadonlySet<EraseKind> | undefined>(undefined);
  /* (from the View panel: grid tiles unless every tile kind is locked, drawn shapes unless Shapes is, free objects only
     with nothing solo'd; within the grid, guardEdit keeps each locked tile kind as it was) */
  {
    const v = vf;
    if (viewIdle(v)) eraseKinds.current = undefined;
    else {
      const tileKinds = VIEW_KINDS.map((k) => k.id).filter((k) => k !== 'shapes' && k !== 'styles' && k !== 'signs' && k !== 'wires');
      const ks = new Set<EraseKind>();
      if (tileKinds.some((k) => !isLocked(v, k))) ks.add('grid');
      if (!isLocked(v, 'shapes')) ks.add('drawn');
      if (!v.solo && !v.lock.length) ks.add('objects');
      eraseKinds.current = ks;
    }
  }
  const [eraseMode, setEraseModeState] = useState<EraseMode>(() => { try { const v = sessionStorage.getItem('tb.editor.eraseFloors'); return v === '1' ? 'all' : v === 'floor' ? 'floor' : 'pieces'; } catch { return 'pieces'; } });
  const eraseFloors = eraseMode === 'all';
  const eraseModeRef = useRef(eraseMode);
  eraseModeRef.current = eraseMode;
  const eraseFloorsRef = { get current() { return eraseModeRef.current === 'all'; } };
  const setEraseMode = (m: EraseMode) => {
    eraseModeRef.current = m;
    setEraseModeState(m);
    try { sessionStorage.setItem('tb.editor.eraseFloors', m === 'all' ? '1' : m === 'floor' ? 'floor' : '0'); } catch { /* this visit */ }
    requestDraw();
  };
  const altHeld = useRef(false);
  const [altDown, setAltDown] = useState(false);
  useEffect(() => {
    if (tool !== 'erase') return;
    const set = (on: boolean) => { if (altHeld.current === on) return; altHeld.current = on; setAltDown(on); requestDraw(); };
    const down = (e: KeyboardEvent) => { if (e.key === 'Alt') set(true); };
    const up = (e: KeyboardEvent) => { if (e.key === 'Alt') set(false); };
    const off = () => set(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', off);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', off); off(); };
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [tool]);
  const eraseOpts = (all = false) => {
    const c = canonNow(), l = layerRef.current;
    /* bare floor erased on a stacked floor opens to the air */
    return { fill: '.', airFill: l && layerKind(c, l) === 'floor' ? '#' : undefined, cad: eraserRef.current.cad, kinds: eraseKinds.current, layer: l, all: all || eraseFloorsRef.current, floorOnly: !all && eraseModeRef.current === 'floor' };
  };
  /* right-click erasing with a painting tool, as the Eraser: nothing is added, so empty space stays empty and a wall
     standing in empty space leaves empty space (editor/erase.ts keepEmpty; not on a stacked floor, where bare floor
     opens to the air) */
  const unfloor = (was: MapDef, next: MapDef, painted: P[] = []) => {
    const air = eraseOpts().airFill, all = eraseFloorsRef.current, floorOnly = eraseModeRef.current === 'floor';
    if (was === next && !all && !floorOnly) return next;
    if (air && !all && !floorOnly) return next;
    const { w, h } = mapSize(next), sm = symmetry(symRef.current, w, h);
    const cells = new Map<string, P>();
    for (const c of painted) for (const q of [c, sm.pt(c)]) if (q && q[0] >= 0 && q[1] >= 0 && q[0] < w && q[1] < h) cells.set(`${q[0]},${q[1]}`, [q[0], q[1]]);
    next.tiles.forEach((row, y) => { const old = was.tiles[y] ?? ''; if (row !== old) for (let x = 0; x < row.length; x++) if (row[x] !== old[x]) cells.set(`${x},${y}`, [x, y]); });
    if (!cells.size) return next;
    /* the Eraser's Floor mode: only bare floor goes, the rest as it was */
    if (floorOnly) return eraseCells(was, [...cells.values()], eraseOpts());
    let tiles: string[];
    if (all) {
      /* the Eraser's Floors too: down to empty space (open air on a stacked floor), bare floor included */
      const rows = next.tiles.map((row) => row.split(''));
      for (const [x, y] of cells.values()) if (rows[y] && x < rows[y].length) rows[y][x] = air ?? ' ';
      tiles = rows.map((row) => row.join(''));
    } else tiles = keepEmpty(was.tiles, next.tiles, [...cells.values()]);
    return tiles.every((r, i) => r === next.tiles[i]) ? next : { ...next, tiles };
  };
  /* erase along a stroke: the brush at each cell, cells already erased in this stroke skipped, mirrored with symmetry */
  const eraseStroke = (a: { group: string; done: Set<string>; all?: boolean }, at: P[]) => {
    const d = defRef.current, { w, h } = mapSize(d), er = eraserRef.current, sm = symmetry(sym, w, h);
    const cells: P[] = [];
    for (const q of at) for (const c of brushCells(q, er.size, er.shape, w, h)) {
      for (const x of [c, sm.pt(c)]) {
        if (!x || a.done.has(`${x[0]},${x[1]}`)) continue;
        a.done.add(`${x[0]},${x[1]}`);
        cells.push([x[0], x[1]]);
      }
    }
    if (!cells.length) return;
    const next = eraseCells(d, cells, eraseOpts(a.all));
    if (sameMap(d, next)) return;
    const first = groupRef.current !== a.group;
    commit(next, a.group);
    if (first) edSfx.erase();
  };
  /* the portal placed last this session, for a portal exit painted next */
  const lastPortal = useRef<P | null>(null);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /* the pointer in tiles, unrounded (the Draw wall tool) */
  /* ---------- the 3D view's turn ring (editor/ringTurn.ts) ----------
     In 3D, what's picked turnable (free objects, contraptions, map art, drawn walls; by the Free objects, Contraptions
     and Map art tools' own picks, or what a Pointer box holds) gets a ring on the floor round it. */
  const ringHover = useRef(false);
  /* a Pointer box turned by the ring: the box moves to what turned (tiles stay put), and keeps exactly those things */
  const ringPin = useRef<{ rect: Rect; set: TurnSet } | null>(null);
  const ringSetNow = (): TurnSet | null => {
    if (!ed3.current?.active || !editable || floatRef.current) return null;
    let st: TurnSet = EMPTY_SET;
    if (tool === 'obj') st = { ...EMPTY_SET, objs: objTool.current?.sel.slice() ?? [] };
    else if (tool === 'ct') st = { ...EMPTY_SET, cts: ctTool.current?.sel ? [ctTool.current.sel] : [] };
    else if (tool === 'art') {
      const L = artTool.current?.layer();
      st = { ...EMPTY_SET, art: L ? artTool.current!.sel.map((i) => ({ layer: L.id, i })) : [] };
    } else if (tool === 'pointer' && selRef.current && ringPin.current?.rect === selRef.current) st = ringPin.current.set;
    else if (tool === 'pointer' && selRef.current) {
      const c = heldNow(defRef.current, selRef.current);
      if (c) st = { objs: c.objs, cts: c.cts, art: c.art, drawn: c.drawn };
    }
    return turnCount(st) ? st : null;
  };
  /* how near the ring a press counts, in tiles: about 9 screen pixels, at least a third of a tile */
  const ringTol = (ring: { r: number }) => Math.max(0.33, 9 / Math.max(4, view.current.s), ring.r * 0.06);
  const worldOf = (e: { clientX: number; clientY: number }): [number, number] => {
    /* (3D: the point on the edited floor under the pointer, editor/edit3d.tsx) */
    const w3 = ed3.current!.world(e);
    if (w3) return [w3[0], w3[1]];
    const { x, y } = local(e);
    const v = view.current;
    return [(x - v.x) / v.s, (y - v.y) / v.s];
  };
  const cellOf = (e: { clientX: number; clientY: number }, clamp = false): P | null => {
    const { x, y } = local(e);
    const v = view.current;
    const { w: mw, h: mh } = mapSize(defRef.current);
    const w3 = ed3.current!.world(e);
    let cx = Math.floor(w3 ? w3[0] : (x - v.x) / v.s), cy = Math.floor(w3 ? w3[1] : (y - v.y) / v.s);
    if (clamp) {
      cx = Math.max(0, Math.min(mw - 1, cx));
      cy = Math.max(0, Math.min(mh - 1, cy));
    }
    return cx < 0 || cy < 0 || cx >= mw || cy >= mh ? null : [cx, cy];
  };
  const setHover = (p: P | null) => {
    const o = hoverRef.current;
    if (o === p || (o && p && same(o, p))) return;
    hoverRef.current = p;
    hoverPos.current.set(p);
    requestDraw();
    /* the start ring follows the pointer while you pick where Play here starts */
    if (pickStartRef.current) requestDraw();
  };
  const pickAt = (p: P) => {
    const d = defRef.current;
    const c = d.tiles[p[1]]?.[p[0]] ?? '#';
    /* a wall shape picks its shape and its material */
    const m = matOf(d, c, p[0], p[1]);
    const shape = CHAR_MAT[c] ? '#' : c;
    setTile(shape);
    if (takesMat(shape)) setMat(m ?? 'plain');
    setMsg({ text: `Picked ${LEGEND[shape]?.name ?? 'Wall'}${m ? `, ${m === 'slick' ? 'slick sticky' : m}` : ''}.` });
  };

  /* what's under a point, top first: a free object, a contraption, a race line, a track, then the tile */
  const pickStack = (w: [number, number]): PtrPick[] => {
    const out: PtrPick[] = [];
    const o = objTool.current?.hit(w);
    if (o) out.push({ k: 'obj', id: o.id });
    const c = ctTool.current?.hit(w);
    if (c) out.push({ k: 'ct', id: c.c.id });
    const rl = defRef.current.mode === 'race' ? raceTool.current?.near(w) : null;
    if (rl) out.push({ k: 'race', i: rl.i });
    const t = trackTool.current?.near(w);
    if (t) out.push({ k: 'track', id: t.id });
    const mk = layerRef.current ? -1 : markTool.current?.nearAt(w) ?? -1;
    if (mk >= 0) out.push({ k: 'mark', i: mk });
    const { w: mw, h: mh } = mapSize(defRef.current);
    const cx = Math.floor(w[0]), cy = Math.floor(w[1]);
    const onMap = cx >= 0 && cy >= 0 && cx < mw && cy < mh && !isEmptyCell(defRef.current, [cx, cy]);
    const ch = onMap && !layerRef.current ? defRef.current.tiles[cy]?.[cx] : undefined;
    const piece = !!ch && ch !== '.' && ch !== ' ' && !isSolidChar(ch);
    if (piece) out.push({ k: 'tile', x: cx, y: cy });
    const artOver = artTool.current?.pickAt(w, 'top');
    if (artOver) out.push({ k: 'art', ...artOver });
    const dp = drawTool.current?.shapeAt(w);
    if (dp && dp.length === 1) out.push({ k: 'draw', i: dp[0] });
    if (onMap && !piece) out.push({ k: 'tile', x: cx, y: cy });
    const artUnder = artTool.current?.pickAt(w, 'under');
    if (artUnder) out.push({ k: 'art', ...artUnder });
    return out;
  };
  /* a picked thing's name, for the Pointer's label (what a click would pick) */
  const pickName = (pk: PtrPick): string => {
    const d = defRef.current;
    if (pk.k === 'tile') return describeCell(d, [pk.x, pk.y]);
    if (pk.k === 'obj') { const o = d.objects?.find((q) => q.id === pk.id); return o ? OBJ[o.kind]?.name ?? 'Free object' : ''; }
    if (pk.k === 'ct') { const c = canonNow().contraptions?.find((q) => q.id === pk.id); return c ? CT[c.kind]?.name ?? 'Contraption' : ''; }
    if (pk.k === 'mark') { const m = d.marks?.[pk.i]; return m ? MARKS[m.k]?.name ?? 'Mode piece' : ''; }
    if (pk.k === 'race') return raceLineLabel(pk.i);
    if (pk.k === 'track') return 'Track';
    if (pk.k === 'draw') { const n = d.drawn?.[pk.i]; return n?.name || (n?.text ? 'Text' : 'Drawn wall'); }
    const L = d.art?.layers.find((q) => q.id === pk.layer);
    return `Map art${L?.name ? `: ${L.name}` : ''}`;
  };
  /* a delegated tool still in its picking state (a Draw wall or Map art tool switched to drawing is the tool itself) */
  const delegOk = (t: string) => (t === 'draw' ? drawTool.current?.mode === 'select' && !drawTool.current.sheet && !drawTool.current.scope.length : t === 'art' ? artTool.current?.sub === 'select' : true);
  /* hands a pick to its own tool, picked (then: the press goes on, so a drag moves it) */
  const pickInto = (pk: Exclude<PtrPick, { k: 'tile' }>, w: [number, number], e: React.PointerEvent | { button: number; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }, press = true) => {
    hoverPick.current = null;
    setToolState(pk.k);
    ptrDelegate.current = true;
    setLinkFrom(null);
    setPicking(null);
    setSel(null);
    const ev = { button: 0, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, buttons: 1 } as never;
    const go = (down: () => void, up: () => void) => { down(); if (!press) up(); };
    /* (nothing picked first: a picked object's turn handle under the click would turn it) */
    if (pk.k === 'obj') { objTool.current!.arm(null); objTool.current!.select([]); return go(() => objTool.current!.onDown(w, e), () => objTool.current!.onUp(w, ev)); }
    if (pk.k === 'ct') { ctTool.current!.arm(null); return go(() => ctTool.current!.onDown(w, e), () => ctTool.current!.onUp(w, ev)); }
    if (pk.k === 'track') { trackTool.current!.select(pk.id); return go(() => trackTool.current!.onDown(w, e), () => trackTool.current!.onUp()); }
    if (pk.k === 'race') return go(() => raceTool.current!.onDown(w, e), () => raceTool.current!.onUp());
    if (pk.k === 'mark') return go(() => markTool.current!.onDown(w, e), () => markTool.current!.onUp());
    if (pk.k === 'draw') {
      const dt = drawTool.current!;
      dt.openSheet(null);
      dt.setMode('select');
      dt.select([[pk.i]]);
      return go(() => dt.onDown(w, e), () => dt.onUp(w, ev));
    }
    const at = artTool.current!;
    if (at.sub !== 'select') at.setSub('select');
    at.select(pk.layer);
    at.sel = [pk.i];
    at.changed();
    return go(() => at.onDown(w, e), () => at.onUp(w, ev));
  };
  /* a Draw stroke, or a Line, Box or Outline shape, from p (right: the right button's floor, the same way) */
  const startStroke = (t: 'paint' | 'line' | 'rect' | 'outline', p: P, right: boolean) => {
    const d = defRef.current, ch = right ? '.' : tile;
    if (t === 'paint') {
      const group = `stroke-${++strokeN.current}`, n = brushN();
      const cells = n > 1 ? brushCells(p, n, 'square', mapSize(d).w, mapSize(d).h) : [p];
      action.current = { k: 'paint', group, last: p, ch, cells: [...cells], base: d, n, erase: right };
      /* (a stroke started on a cannon or a loop of the same kind turns it: its start aim, its size; pieces.ts) */
      const again = !right && n === 1 && d.tiles[p[1]]?.[p[0]] === ch ? cyclePieceOpt(d, p[0], p[1]) ?? cycleTrapDir(d, p[0], p[1]) : null;
      let next = again ?? paint(d, cells, ch, sym, right ? 'plain' : mat, only(ch));
      if (right) next = unfloor(d, next, cells);
      /* a portal exit links itself: to the portal placed last if that has no exit yet, else the nearest free one */
      if (ch === 'P' && next !== d) next = autoLinkExit(next, p, lastPortal.current);
      if (ch === 'p' && next !== d) lastPortal.current = p;
      commit(next, group);
      edSfx.put(ch, right);
      return;
    }
    action.current = { k: 'shape', base: d, start: p, form: t, ch, erase: right };
    setDef(right ? unfloor(d, paint(d, [p], ch, sym, 'plain', only(ch)), [p]) : paint(d, [p], ch, sym, mat, only(ch)));
    edSfx.start(ch, right);
  };
  /* Paint, Line or Box let go on a piece without dragging: it's picked, as the Pointer picks it (a tile: its settings,
     the tool stays; a free object, contraption, track or race line: its own tool, back to this one on empty floor) */
  const pickUnder = (a: Extract<Action, { k: 'pend' }>) => {
    const pk = a.top;
    if (pk.k === 'tile') {
      showAuto({ x: pk.x, y: pk.y, w: 1, h: 1 });
      edSfx.select();
      return;
    }
    pickInto(pk, a.w ?? [a.p[0] + 0.5, a.p[1] + 0.5], { button: 0, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false }, false);
    delegateFrom.current = a.t;
    edSfx.select();
  };
  /* the active tool's own press */
  const toolDown = (w: [number, number], e: React.PointerEvent) => {
    if (tool === 'draw') return drawTool.current!.onDown(w, e);
    if (tool === 'obj') return objTool.current!.onDown(w, e);
    if (tool === 'ct') return ctTool.current!.onDown(w, e);
    if (tool === 'track') return trackTool.current!.onDown(w, e);
    if (tool === 'race') return raceTool.current!.onDown(w, e);
    if (tool === 'mark') return markTool.current!.onDown(w, e);
    if (tool === 'art') return artTool.current!.onDown(w, e);
  };
  /* the Pointer's second press on a spot let go without dragging: the next thing stacked there is picked */
  const cycPick = (a: Extract<Action, { k: 'cyc' }>) => {
    const stack = pickStack(a.w);
    const i = a.next % Math.max(1, stack.length);
    lastPick.current = { x: a.w[0], y: a.w[1], i, n: stack.length };
    const pk = stack[i];
    if (!pk) return;
    if (pk.k !== 'tile') return pickInto(pk, a.w, a.e, false);
    objTool.current?.select([]);
    ctTool.current?.select(null);
    if (tool !== 'pointer') { setToolState('pointer'); ptrDelegate.current = false; delegateFrom.current = null; }
    pointerClick([pk.x, pk.y], false, null);
  };
  const downNow = (e: React.PointerEvent) => {
    const el = canvasRef.current!;
    try { el.setPointerCapture(e.pointerId); } catch { /* a tap replayed after its finger lifted */ }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      /* two fingers: pinch and pan; drop whatever one finger started */
      const a = action.current;
      if (a?.k === 'shape') setDef(a.base);
      if (a?.k === 'move') cancelFloat();
      action.current = null;
      const [p1, p2] = [...pointers.current.values()];
      const m = local({ clientX: (p1.x + p2.x) / 2, clientY: (p1.y + p2.y) / 2 });
      pinch.current = { d: Math.hypot(p1.x - p2.x, p1.y - p2.y), mx: m.x, my: m.y, v: { ...view.current } };
      return;
    }
    if (pointers.current.size > 2) return;
    const pos = local(e);
    if (e.button === 1 || space.current || !editable) {
      e.preventDefault();
      action.current = { k: 'pan', sx: pos.x, sy: pos.y, vx: view.current.x, vy: view.current.y };
      return;
    }
    /* Rows and columns on: a click on the + between two lines inserts one there, on the − of a line deletes it */
    const gut = e.button === 0 ? gutterAt(e) : null;
    if (gut) {
      e.preventDefault();
      lineCmd(gut.axis, gut.kind, gut.axis === 'col' ? [gut.i, 0] : [0, gut.i], { one: true, copy: e.altKey });
      gutterHover.current = null;
      requestDraw();
      return;
    }
    /* the 3D view's turn ring: a press on it turns what's picked about the up axis (Shift: free, else 15° steps) */
    if (e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const rs = ringSetNow(), d0 = defRef.current, ring = rs && ringOf(d0, rs), w = ring ? worldOf(e) : null;
      if (rs && ring && w && onRing(ring, w, ringTol(ring))) {
        e.preventDefault();
        action.current = { k: 'ring', base: d0, set: rs, ring, from: w, deg: 0 };
        requestDraw();
        return;
      }
    }
    if (e.button === 0 && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.pointerType === 'mouse' && !modReplay.current && !floatRef.current && !OWN_CTRL_TOOLS.has(tool)) {
      action.current = { k: 'modpend', sx: pos.x, sy: pos.y, vx: view.current.x, vy: view.current.y, e };
      return;
    }
    /* the map's edges and corners: drag to resize the map */
    if (e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !floatRef.current && !pickStartRef.current) {
      const ed = edgeAt(e);
      if (ed) {
        action.current = { k: 'resize', ed, sx: pos.x, sy: pos.y, r: { top: 0, right: 0, bottom: 0, left: 0 }, cut: [] };
        return;
      }
    }
    const p = cellOf(e);
    /* picking where Play here starts */
    if (pickStartRef.current) {
      if (e.button === 2) return setPickStart(false);
      const ch = p ? defRef.current.tiles[p[1]]?.[p[0]] : undefined;
      /* (empty space is floor a ball rolls on, shared/map.ts isVoidChar: a classic map is mostly that) */
      if (!p || !ch || isSolidChar(ch)) return setMsg({ text: 'Pick an open tile to start on.', err: true });
      setPickStart(false);
      /* (on the layer you're on: the map's own number for it) */
      setPlayStart((s) => ({ ...s, cell: mapCell(p[0], p[1], layerRef.current) }));
      setPlaying(true);
      return;
    }
    const f = floatRef.current;
    if (f && f.kind === 'paste') {
      if (e.button === 2) return cancelFloat();
      /* a click on the stamp just put down (it hasn't moved off it): pick it, a drag moves it */
      if (e.button === 0 && f.dropped && f.dropped[0] === f.x && f.dropped[1] === f.y) {
        cancelFloat();
        const r = selRef.current;
        if (p && r && inSel(p, r)) startMove(defRef.current, r, p, p);
        return;
      }
      return dropFloat(e.shiftKey);
    }
    /* The Pointer picks what's on top, anything you can see: a free object, a contraption, a race line, a track, a mode
       piece, map art over the pieces, a drawn wall, then the tile (map art under the pieces last). A second click on
       the same spot picks the next thing stacked there (Alt-click too); a drag moves what's picked. A piece's click
       goes on to its own tool, with the Pointer still lit in the rail. */
    const delegating = ptrDelegate.current && DELEGATE_TOOLS.has(tool);
    if (delegating && !delegOk(tool)) ptrDelegate.current = false;
    if (e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && editable && (tool === 'pointer' || (delegating && delegOk(tool)))) {
      const w = worldOf(e);
      /* (picked from Paint, Line or Box: only what those pick, so a click on floor with art on it paints) */
      const stack = pickStack(w).filter((q) => !delegateFrom.current || PAINT_PICKS.has(q.k));
      const own = stack[0] && stack[0].k === tool;
      const armed = (tool === 'obj' && objTool.current?.kind) || (tool === 'ct' && ctTool.current?.kind);
      const nearPx = (q: [number, number] | null | undefined) => !!q && Math.hypot(q[0] - w[0], q[1] - w[1]) * view.current.s < 12;
      const onHandle = (tool === 'obj' && [objTool.current?.turnHandle(), ...(objTool.current?.sizeHandles().map((h) => h.at) ?? [])].some(nearPx))
        || (tool === 'draw' && (() => { const hs = drawTool.current?.handles(); return !!hs && [hs.rot, hs.pivot, ...hs.pts].some(nearPx); })())
        || (tool === 'art' && (() => { const b = artTool.current?.selBox(); return !!b && [b.turn, ...b.corners].some(nearPx); })());
      /* (Alt with only a tile there is still the eyedropper) */
      const altPick = e.altKey && stack.some((q) => q.k !== 'tile');
      const lp = lastPick.current;
      const sameSpot = !!lp && Math.hypot(lp.x - w[0], lp.y - w[1]) < 0.3;
      /* a second press on the same spot with more than one thing there: let go without dragging and the next one is
         picked; a drag moves what's picked now */
      if (!e.altKey && sameSpot && stack.length > 1 && !onHandle && !cycAgain.current && lp!.n === stack.length) {
        action.current = { k: 'cyc', sx: e.clientX, sy: e.clientY, w, e, next: (lp!.i + 1) % stack.length };
        return;
      }
      const again = cycAgain.current;
      cycAgain.current = false;
      if (e.altKey && !altPick) { /* falls through to the eyedropper */ } else if (again || tool === 'pointer' || altPick || (!own && !armed && !onHandle)) {
        const i = e.altKey && stack.length > 1 ? (lp && sameSpot ? lp.i + 1 : 1) % stack.length : again && lp ? Math.min(lp.i, stack.length - 1) : 0;
        lastPick.current = { x: w[0], y: w[1], i, n: stack.length };
        const pk = stack[i];
        if (pk && pk.k !== 'tile') {
          /* (already picked in its own tool: the tool's own press, so a drag moves it) */
          if (again && pk.k === tool) return toolDown(w, e);
          return pickInto(pk, w, e);
        }
        /* the tile (or nothing): the Pointer's own click (picked from Paint, Line or Box: back to that tool, and this
           click is that tool's) */
        if (tool !== 'pointer') {
          objTool.current?.select([]);
          ctTool.current?.select(null);
          const back = delegateFrom.current;
          delegateFrom.current = null;
          setToolState(back ?? 'pointer');
          ptrDelegate.current = false;
          if (back) {
            if (!p) return;
            if (!isEmptyCell(defRef.current, p)) action.current = { k: 'pend', t: back, p, sx: e.clientX, sy: e.clientY, top: { k: 'tile', x: p[0], y: p[1] } };
            else startStroke(back, p, false);
            return;
          }
        }
        if (!p) return setSel(null);
        if (picking) return finishPick(p);
        const r = selRef.current;
        if (r && inSel(p, r)) startMove(defRef.current, r, p, p);
        else action.current = { k: 'press', start: p, shift: false, base: r };
        return;
      }
    }
    /* the Draw wall tool takes every click, off the map's cells too (Alt and Ctrl mean its own things there) */
    if (tool === 'draw') return drawTool.current!.onDown(worldOf(e), e);
    if (tool === 'obj') return objTool.current!.onDown(worldOf(e), e);
    if (tool === 'ct') return ctTool.current!.onDown(worldOf(e), e);
    if (tool === 'track') return trackTool.current!.onDown(worldOf(e), e);
    if (tool === 'race') return raceTool.current!.onDown(worldOf(e), e);
    if (tool === 'height') return heightTool.current!.onDown(worldOf(e), e);
    if (tool === 'mark') return markTool.current!.onDown(worldOf(e), e);
    if (tool === 'art') return artTool.current!.onDown(worldOf(e), e);
    if (tool === 'decor') return decorTool.current!.onDown(worldOf(e), e);
    if (tool === 'hint') return hintTool.current!.onDown(worldOf(e), e);
    if (!p) {
      if (tool === 'pointer' && !e.shiftKey && !e.ctrlKey && !e.metaKey) setSel(null);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.button === 0 && !e.altKey && tool !== 'pointer') {
      action.current = { k: 'quick' };
      if (isEmptyCell(defRef.current, p)) return setSel(null);
      return showAuto({ x: p[0], y: p[1], w: 1, h: 1 });
    }
    /* the inspector waiting for a map click (a portal's exit, a button to link), from a tool other than the Pointer */
    if (picking && tool !== 'pointer') return finishPick(p);
    /* the Eraser with Alt (Shift+Alt: a box): floors too once the pointer moves to another cell; let go where it was
       pressed and it's the eyedropper, as Alt is with every tool */
    if (e.altKey && e.button === 0 && tool === 'erase' && editable) {
      action.current = { k: 'erasealt', base: defRef.current, start: p, box: e.shiftKey };
      return;
    }
    /* Shift+Alt-click a wall with a painting tool: the brush's material on it, its shape kept (Fill: the whole wall it's
       part of). editor/matOps.ts */
    if (e.altKey && e.shiftKey && e.button === 0 && isPaintTool(tool)) {
      const d = defRef.current, m = CHAR_MAT[tile] ?? matRef.current;
      if (!takesMaterial(d, p)) return setMsg({ text: 'Shift+Alt-click a wall to change its material.', err: true });
      const next = setMaterial(d, tool === 'fill' ? wallArea(d, p) : [p], m);
      commit(next);
      if (next !== d) edSfx.put('#', false);
      return setMsg({ text: next === d ? `Already ${matLabel(m).toLowerCase()}.` : `Now ${matLabel(m).toLowerCase()}.` });
    }
    if (e.altKey || tool === 'pick') {
      pickAt(p);
      if (tool === 'pick') setToolState(prevTool.current);
      return;
    }
    const ch = e.button === 2 ? '.' : tile;
    const d = defRef.current;
    /* a curved piece or wall style brush: placed, or painted on walls (right-click takes it off) */
    const wb = wallBrushRef.current;
    if (wb && isPaintTool(tool)) {
      const erase = e.button === 2, group = `wall-${++strokeN.current}`;
      /* a trim on one side of a wall: the side nearest the pointer (right-click: back to the wall's own) */
      if (wb.k === 'style' && wb.edge) {
        const { cell, side } = sideAt(d, worldOf(e));
        const next = setEdgeTrim(d, cell, side, erase ? undefined : wb.trim ?? null);
        if (next === d && !isWallTileCh(d.tiles[cell[1]]?.[cell[0]])) setMsg({ text: 'Click near the side of a wall.', err: true });
        commit(next, group);
        if (next !== d) edSfx.put('#', erase);
        return;
      }
      const next = tool === 'fill' ? brushFill(d, wb, p, erase, sym, mat) : brushAt(d, wb, [p], erase, sym, mat);
      if (next === d && wb.k === 'shape' && !erase) setMsg({ text: 'It doesn’t fit there.', err: true });
      commit(next, group);
      if (wb.k === 'style' && tool !== 'fill') wbDrag.current = { last: p, group, erase };
      if (next !== d) edSfx.put('#', erase);
      return;
    }
    /* (a painter the piece doesn't take paints one at a time: paintAs) */
    const pt = paintAs(tool);
    /* the selection painting just made: a press on it drags it; a press anywhere else paints (and replaces it) */
    const fresh = paintedSel.current;
    if (e.button === 0 && fresh && selRef.current === fresh && inSel(p, fresh) && isPaintTool(tool) && !wallBrushRef.current) {
      startMove(d, fresh, p);
      (action.current as Extract<Action, { k: 'move' }>).auto = true;
      return;
    }
    if (e.button === 0 && (pt === 'paint' || pt === 'line' || pt === 'rect' || pt === 'outline')) {
      /* (pieces: tiles, free objects, contraptions and mode pieces; painting over map art, drawn walls, tracks and race
         lines paints) */
      const top = pickStack(worldOf(e)).find((q) => PAINT_PICKS.has(q.k));
      if (top) {
        action.current = { k: 'pend', t: pt, p, sx: e.clientX, sy: e.clientY, top, w: worldOf(e) };
        return;
      }
    }
    switch (pt) {
      case 'pointer': {
        if (picking) {
          finishPick(p);
          break;
        }
        /* right-click: the tile's menu */
        if (e.button === 2) {
          openCtx(e.clientX, e.clientY, p);
          break;
        }
        if (e.button !== 0) break;
        const r = selRef.current;
        /* (Shift, Cmd or Ctrl adds to what you picked) */
        const add = e.shiftKey || e.metaKey || e.ctrlKey;
        if (!add && r && inSel(p, r)) startMove(d, r, p, p);
        /* (adding goes to what you picked, not to a selection made for you by painting) */
        else action.current = { k: 'press', start: p, shift: add, base: add && r === autoSel.current ? null : r };
        break;
      }
      case 'paint':
      case 'line':
      case 'rect':
      case 'outline':
        startStroke(pt, p, e.button === 2);
        break;
      case 'fill':
        commit(e.button === 2 ? unfloor(d, paint(d, flood(d, p), ch, sym, 'plain', only(ch)), flood(d, p)) : paint(d, flood(d, p), ch, sym, mat, only(ch)));
        if (defRef.current !== d) edSfx.fill(flood(d, p).length, ch, e.button === 2);
        showPlaced(flood(d, p), ch, 'fill');
        break;
      case 'wire':
        wireClick(p);
        break;
      case 'sign':
        if (e.button === 0) signClick(p);
        break;
      case 'erase': {
        /* the Eraser erases the painter's way: a Line, Box or Outline (Shift: a box), Fill's area, or a stroke */
        const ek = painterRef.current.kind;
        if (e.shiftKey || ek === 'line' || ek === 'rect' || ek === 'outline') {
          action.current = { k: 'erasebox', base: d, start: p, end: p, form: e.shiftKey || ek === 'paint' || ek === 'fill' ? 'rect' : ek };
          setDef(eraseCells(d, [p], eraseOpts()));
          break;
        }
        if (ek === 'fill') {
          const next = eraseCells(d, flood(d, p), eraseOpts());
          if (!sameMap(d, next)) {
            commit(next);
            edSfx.erase();
          }
          break;
        }
        const a = { k: 'erase' as const, group: `erase-${++strokeN.current}`, last: p, done: new Set<string>(), base: d };
        action.current = a;
        eraseStroke(a, [p]);
        break;
      }
    }
  };
  const moveNow = (e: React.PointerEvent) => {
    /* back over the map after naming it: the name lets go, so the next key is a tool key (the name saves as typed) */
    if (e.pointerType === 'mouse' && (document.activeElement as HTMLElement | null)?.classList.contains('tbe-name')) {
      const h = nameHold.current;
      if (h === 'armed') nameHold.current = { x: e.clientX, y: e.clientY };
      else if (!h || Math.hypot(e.clientX - h.x, e.clientY - h.y) > 48) (document.activeElement as HTMLElement).blur();
    }
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (collab.current) {
      const { x, y } = local(e), v = view.current;
      const r = selRef.current;
      collab.current.cursor((x - v.x) / v.s, (y - v.y) / v.s, r ? [r.x, r.y, r.w, r.h] : null);
    }
    const pz = pinch.current;
    if (pz && pointers.current.size >= 2) {
      const [p1, p2] = [...pointers.current.values()];
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      const m = local({ clientX: (p1.x + p2.x) / 2, clientY: (p1.y + p2.y) / 2 });
      const s = Math.max(0.5, Math.min(MAX_S, pz.v.s * (d / pz.d)));
      setView(s, m.x - (pz.mx - pz.v.x) * (s / pz.v.s), m.y - (pz.my - pz.v.y) * (s / pz.v.s));
      return;
    }
    const a = action.current;
    if (a?.k === 'modpend') {
      const pos = local(e);
      if (Math.hypot(pos.x - a.sx, pos.y - a.sy) < 4) return;
      action.current = { k: 'pan', sx: a.sx, sy: a.sy, vx: a.vx, vy: a.vy };
      wrapRef.current?.classList.add('panning');
      setView(view.current.s, a.vx + pos.x - a.sx, a.vy + pos.y - a.sy);
      return;
    }
    if (a?.k === 'pan') {
      const pos = local(e);
      setView(view.current.s, a.vx + pos.x - a.sx, a.vy + pos.y - a.sy);
      return;
    }
    /* pressed on a piece with Paint, Line or Box: past a few pixels (or onto another cell) it's a drag, painted from
       the cell it started on */
    if (a?.k === 'cyc') {
      if (Math.hypot(e.clientX - a.sx, e.clientY - a.sy) < 5) return;
      action.current = null;
      cycAgain.current = true;
      downNow(a.e);
      return moveNow(e);
    }
    if (a?.k === 'pend') {
      const q = cellOf(e);
      if (Math.hypot(e.clientX - a.sx, e.clientY - a.sy) < 5 && (!q || same(q, a.p))) return;
      action.current = null;
      startStroke(a.t, a.p, false);
      return moveNow(e);
    }
    const p = cellOf(e);
    setHover(p);
    /* the Pointer: an outline on what a click would pick */
    if (editable && !a && e.pointerType === 'mouse' && (tool === 'pointer' || (ptrDelegate.current && DELEGATE_TOOLS.has(tool) && delegOk(tool)))) {
      const top = pickStack(worldOf(e))[0] ?? null;
      const was = hoverPick.current;
      const nextPick = top && top.k !== tool ? top : null;
      const name = top ? pickName(top) : '';
      if (JSON.stringify(was) !== JSON.stringify(nextPick) || name !== hoverName.current) { hoverPick.current = nextPick; hoverName.current = name; requestDraw(); }
    } else if (hoverPick.current || hoverName.current) { hoverPick.current = null; hoverName.current = ''; requestDraw(); }
    /* the turn ring: hovered (it says its axis and angle), or dragged */
    if (!a && ed3.current?.active) {
      const rs = ringSetNow(), ring = rs && ringOf(defRef.current, rs), w = ring ? worldOf(e) : null;
      const on = !!(ring && w && onRing(ring, w, ringTol(ring)));
      const wr = wrapRef.current;
      if (on !== ringHover.current) {
        ringHover.current = on;
        if (wr && !on && wr.dataset.edge === 'move') wr.dataset.edge = '';
        requestDraw();
      }
      /* (over the ring, the tool under it waits: no placing ghost, no edge cursor) */
      if (on) {
        if (wr && wr.dataset.edge !== 'move') wr.dataset.edge = 'move';
        return;
      }
    }
    if (a?.k === 'ring') {
      const w = worldOf(e), deg = snapDeg(dragDeg(a.ring, a.from, w), e.shiftKey);
      if (deg !== a.deg) {
        a.deg = deg;
        setDef(turnSet(a.base, a.set, a.ring.x, a.ring.y, deg));
        requestDraw();
      }
      return;
    }
    if (tool === 'draw') return drawTool.current!.onMove(worldOf(e), e);
    if (tool === 'obj') return objTool.current!.onMove(worldOf(e), e);
    if (tool === 'ct') return ctTool.current!.onMove(worldOf(e), e);
    if (tool === 'track') return trackTool.current!.onMove(worldOf(e), e);
    if (tool === 'race') return raceTool.current!.onMove(worldOf(e), e);
    if (tool === 'height') return heightTool.current!.onMove(worldOf(e), e);
    if (tool === 'mark') return markTool.current!.onMove(worldOf(e), e);
    if (tool === 'art') return artTool.current!.onMove(worldOf(e), e);
    if (tool === 'decor') return decorTool.current!.onMove(worldOf(e), e);
    if (tool === 'hint') return hintTool.current!.onMove(worldOf(e), e);
    const wd = wbDrag.current, wbr = wallBrushRef.current;
    if (wd && wbr) {
      const q = p ?? cellOf(e, true)!;
      if (!same(q, wd.last)) {
        commit(brushAt(defRef.current, wbr, lineCells(wd.last, q), wd.erase, sym, matRef.current), wd.group);
        wd.last = q;
      }
      return;
    }
    const f = floatRef.current;
    if (f) {
      const q = p ?? cellOf(e, true);
      if (q && (f.x !== q[0] - f.grab[0] || f.y !== q[1] - f.grab[1])) {
        floatRef.current = { ...f, x: q[0] - f.grab[0], y: q[1] - f.grab[1] };
        if (a?.k === 'move') a.moved = true;
        syncFloat();
      }
      return;
    }
    if (a?.k === 'resize') {
      const pos = local(e), v = view.current, { w, h } = mapSize(defRef.current);
      const dx = Math.round((pos.x - a.sx) / v.s), dy = Math.round((pos.y - a.sy) / v.s);
      /* (held to the size limits, said once) */
      const fit = (n: number, size: number) => Math.max(MAP_SIDE_MIN - size, Math.min(MAP_SIDE_MAX - size, n));
      const want: Grow = { left: a.ed.l ? -dx : 0, right: a.ed.r ? dx : 0, top: a.ed.t ? -dy : 0, bottom: a.ed.b ? dy : 0 };
      const r: Grow = { left: fit(want.left, w), right: fit(want.right, w), top: fit(want.top, h), bottom: fit(want.bottom, h) };
      if (JSON.stringify(r) !== JSON.stringify(want) && !a.told) {
        a.told = true;
        setMsg({ text: `Maps are ${MAP_SIDE_MIN} to ${MAP_SIDE_MAX} tiles a side.`, err: true });
      }
      if (JSON.stringify(r) !== JSON.stringify(a.r)) {
        a.r = r;
        a.cut = cutBy(defRef.current, r);
        requestDraw();
      }
      return;
    }
    /* over a map edge: the resize cursor */
    if (!a && rowsModeRef.current) {
      const gh = gutterAt(e);
      if (JSON.stringify(gh) !== JSON.stringify(gutterHover.current)) {
        gutterHover.current = gh;
        requestDraw();
      }
    }
    if (!a && e.pointerType === 'mouse') {
      const ed = edgeAt(e), hp = cellOf(e), fresh = paintedSel.current;
      const cur = gutterHover.current ? 'pointer' : ed ? edgeCursor(ed) : hp && fresh && selRef.current === fresh && inSel(hp, fresh) && isPaintTool(tool) && !wallBrushRef.current ? 'move' : '';
      const wr = wrapRef.current;
      if (wr && (wr.dataset.edge ?? '') !== cur) wr.dataset.edge = cur;
      if (JSON.stringify(ed) !== JSON.stringify(edgeHover.current)) {
        edgeHover.current = ed;
        requestDraw();
      }
    }
    if (!a) return;
    const q = p ?? cellOf(e, true)!;
    if (a.k === 'erasealt') {
      if (same(q, a.start)) return;
      if (a.box) {
        action.current = { k: 'erasebox', base: a.base, start: a.start, end: q, form: 'rect', all: true };
        setDef(eraseCells(a.base, formCells('rect', a.start, q), eraseOpts(true)));
      } else {
        const s2 = { k: 'erase' as const, group: `erase-${++strokeN.current}`, last: q, done: new Set<string>(), base: a.base, all: true };
        action.current = s2;
        eraseStroke(s2, lineCells(a.start, q));
      }
      requestDraw();
      return;
    }
    if (a.k === 'erase') {
      if (same(q, a.last)) return;
      eraseStroke(a, lineCells(a.last, q));
      a.last = q;
      return;
    }
    if (a.k === 'erasebox') {
      if (same(q, a.end)) return;
      a.end = q;
      setDef(eraseCells(a.base, formCells(a.form, a.start, q), eraseOpts(a.all)));
      return;
    }
    if (a.k === 'paint') {
      if (same(q, a.last)) return;
      /* every cell between two pointer events, so fast strokes have no gaps (each one the brush's square) */
      const line = lineCells(a.last, q), { w, h } = mapSize(defRef.current);
      const seg = a.n > 1 ? [...new Map(line.flatMap((c) => brushCells(c, a.n, 'square', w, h)).map((c) => [`${c[0]},${c[1]}`, c] as const)).values()] : line;
      const was = defRef.current, next = paint(was, seg, a.ch, sym, a.ch === '.' ? 'plain' : matRef.current, only(a.ch));
      commit(a.erase ? unfloor(was, next, seg) : next, a.group);
      a.cells.push(...seg);
      a.last = q;
      edSfx.drag(a.ch, q);
    } else if (a.k === 'shape') {
      const next = paint(a.base, formCells(a.form, a.start, q), a.ch, sym, a.ch === '.' ? 'plain' : matRef.current, only(a.ch));
      setDef(guardEdit(vfRef.current, a.base, a.erase ? unfloor(a.base, next, formCells(a.form, a.start, q)) : next));
      a.end = q;
      edSfx.drag(a.ch, q);
    } else if (a.k === 'marquee') {
      if (!same(q, a.start)) a.moved = true;
      setSel(freeSel(a.base ? addToSel(a.base, rectOf(a.start, q)) : rectOf(a.start, q)));
    } else if (a.k === 'press') {
      if (same(q, a.start)) return;
      const d = defRef.current;
      groupRef.current = null;
      if (a.shift || isEmptyCell(d, a.start, true) || lockedCell(vfRef.current, d, a.start)) {
        /* from empty space (or with Shift, adding to what's picked): a box, as Select draws */
        action.current = { k: 'marquee', start: a.start, moved: true, base: a.shift ? a.base : null };
        setSel(freeSel(a.shift && a.base ? addToSel(a.base, rectOf(a.start, q)) : rectOf(a.start, q)));
      } else {
        /* from an element: pick it and carry it along */
        const r = { x: a.start[0], y: a.start[1], w: 1, h: 1 };
        setSel(r);
        startMove(d, r, a.start);
        const f2 = floatRef.current!;
        floatRef.current = { ...f2, x: q[0] - f2.grab[0], y: q[1] - f2.grab[1] };
        (action.current as Extract<Action, { k: 'move' }>).moved = true;
        syncFloat();
        edSfx.select();
      }
    }
  };
  /* Select and the Pointer move what's selected through the same floating clip as a paste */
  const startMove = (d: MapDef, r: Rect, p: P, click?: P) => {
    const { clip: c, rest, r2, carry: held } = liftNow(d, r, true);
    const carry = held ?? undefined;
    floatRef.current = { kind: 'move', orig: d, base: rest, clip: c, x: r.x, y: r.y, grab: [p[0] - r.x, p[1] - r.y], sel: r, masked: !!r2.cells, carry, from: carry ? [r.x, r.y] : undefined };
    action.current = { k: 'move', moved: false, click };
    syncFloat();
  };
  const addToSel = (base: Rect, box: Rect) => selOf([...selCells(base), ...rectCells(box)]);
  /* a box less the cells whose content is locked in the View panel (as it is when nothing's locked) */
  const freeSel = (r: Rect | null): Rect | null => {
    const v = vfRef.current, d = defRef.current;
    if (!r || viewIdle(v)) return r;
    return selOf(selCells(r).filter((c) => !lockedCell(v, d, c)));
  };
  /* A selection made for you, outside the Pointer: what you just painted, or a Ctrl/Cmd-click. Its settings show with
     any tool. Only the selection changes, so undo is untouched. */
  const autoSel = useRef<Rect | null>(null);
  /* the selection Select after painting made (showPlaced): a press on it with a painter drags it */
  const paintedSel = useRef<Rect | null>(null);
  const showAuto = (r: Rect) => {
    autoSel.current = r;
    setSel(r);
  };
  const gravityTold = useRef(false);
  const showPlaced = (cells: P[], ch: string, how: 'stroke' | 'shape' | 'fill' = 'stroke') => {
    if (tool === 'pointer') return;
    const d = defRef.current;
    /* a gravity-only piece on a top-down map: said once, with the fix (the Check tab only said so later) */
    if ((GRAVITY_PIECE_CHARS.includes(ch) || ch === 'c') && !d.gravity && !gravityTold.current && cells.some((c) => d.tiles[c[1]]?.[c[0]] === ch)) {
      gravityTold.current = true;
      setMsg({ text: `${shortName(ch)} works with gravity on.`, act: { label: 'Turn gravity on', run: () => commit({ ...defRef.current, gravity: 11 }) } });
    }
    const on = cells.filter((c) => d.tiles[c[1]]?.[c[0]] === ch);
    const last = on[on.length - 1];
    const after = painterRef.current.after && ch !== '.' && !!last;
    const made = after && how === 'shape' ? selOf(on) : after && how === 'stroke' && ONE_AT_A_TIME.has(ch) ? { x: last[0], y: last[1], w: 1, h: 1 } : null;
    const r = made ?? (!last || !hasSettings(ch) ? null : on.length > 1 && groupSettable(ch) ? selOf(on) : { x: last[0], y: last[1], w: 1, h: 1 });
    /* (only what Select after painting chose is dragged by a press; a piece shown for its settings still paints on a
       drag and picks on a click) */
    paintedSel.current = made;
    if (r) showAuto(r);
    else if (selRef.current && selRef.current === autoSel.current) setSel(null);
  };
  /* Resizing (the Map tab's Size, the status bar's size chip, the map's edges): each side grows by r (less than 0
     shrinks); new cells are wall. What a shrink would cut off is shown in red and asked about once; one undo step puts
     it all back. The map stays where it was on screen, so a grown left or top edge leaves everything in place. */
  const resizeAsk = useRef<{ r: Grow; cut: P[] } | null>(null);
  /* the edge (or corner) under the mouse, lit so it reads as a handle */
  const edgeHover = useRef<Edges | null>(null);
  /* ---------- rows and columns (editor/rowsCols.ts) ----------
     Insert or delete whole rows and columns: at the pointed cell, or across the picked area (3 rows picked: 3 rows);
     from the tile menu's Rows and columns, the Edit menu, or the map's edges while Rows and columns is on (the Map tab):
     a + between two columns inserts one there, a − on a column deletes it (rows the same on the left). One undo step. */
  const [rowsMode, setRowsMode] = useState(false);
  const rowsModeRef = useRef(rowsMode);
  rowsModeRef.current = rowsMode;
  const lineCmd = (axis: 'row' | 'col', kind: 'before' | 'after' | 'delete', at?: P, opts: { copy?: boolean; one?: boolean } = {}) => {
    if (!editable) return;
    const r = selRef.current;
    const p = at ?? hoverRef.current ?? (r ? [r.x, r.y] as P : null);
    if (!p && !r) return setMsg({ text: 'Point at a tile, or pick an area, first.' });
    /* (the picked area when the cell is in it, else the cell) */
    const span = r && !opts.one && (!at || inSel(at, r)) ? r : { x: p![0], y: p![1], w: 1, h: 1 };
    const lo = axis === 'col' ? span.x : span.y, n = axis === 'col' ? span.w : span.h;
    const del = kind === 'delete';
    const res = changeLines(canonNow(), { axis, at: del || kind === 'before' ? lo : lo + n, n, del, copy: opts.copy, sym: symRef.current });
    if (res.error) return setMsg({ text: res.error, err: true });
    cancelFloat();
    commit(swapLayer(res.def, layerRef.current));
    setSel(null);
    edSfx.put?.('#', del);
    const word = axis === 'col' ? (res.lines === 1 ? 'column' : 'columns') : res.lines === 1 ? 'row' : 'rows';
    const which = res.lines === 1 ? ` ${lo + 1}` : '';
    const gone = goneText(res.gone);
    setMsg({ text: del ? `Deleted ${res.lines === 1 ? `${word}${which}` : `${res.lines} ${word}`}${gone ? `: ${gone}` : ''}.` : `Inserted ${res.lines} ${word}${symRef.current !== 'none' && res.lines > n ? ' (mirrored too)' : ''}.` });
  };
  const addWallBorder = () => {
    const c = canonNow(), next = addBorder(c);
    if (next === c) return setMsg({ text: 'The edge is already wall or pieces all round.' });
    commit(swapLayer(next, layerRef.current));
    setMsg({ text: 'Wall border added. Undo takes it off.' });
  };
  /* the edges while Rows and columns is on: what a point there would do (screen pixels) */
  const GUTTER = 18;
  const gutterAt = (e: { clientX: number; clientY: number }): { axis: 'row' | 'col'; kind: 'before' | 'delete'; i: number } | null => {
    if (!rowsModeRef.current || !editable) return null;
    const { x, y } = local(e), v = view.current, { w, h } = mapSize(defRef.current);
    const x0 = v.x, y0 = v.y, x1 = v.x + w * v.s, y1 = v.y + h * v.s;
    const top = y >= y0 - GUTTER && y < y0 && x >= x0 - 4 && x <= x1 + 4, left = x >= x0 - GUTTER && x < x0 && y >= y0 - 4 && y <= y1 + 4;
    if (!top && !left) return null;
    const along = top ? (x - x0) / v.s : (y - y0) / v.s, size = top ? w : h;
    const near = Math.round(along), edge = Math.abs(along - near) * v.s <= Math.max(4, v.s * 0.22);
    if (edge && near >= 0 && near <= size) return { axis: top ? 'col' : 'row', kind: 'before', i: near };
    const i = Math.floor(along);
    return i >= 0 && i < size ? { axis: top ? 'col' : 'row', kind: 'delete', i } : null;
  };
  const gutterHover = useRef<ReturnType<typeof gutterAt>>(null);
  const applyResize = async (r: Grow) => {
    if (!editable || (!r.top && !r.right && !r.bottom && !r.left)) return;
    const d0 = defRef.current, next = resize(d0, r, ' ');
    if (next === d0) return setMsg({ text: `Maps are ${MAP_SIDE_MIN} to ${MAP_SIDE_MAX} tiles a side.`, err: true });
    const cut = cutBy(canonNow(), r);
    if (cut.length) {
      resizeAsk.current = { r, cut: cutBy(d0, r) };
      requestDraw();
      const ok = await confirmUi(`Cut off ${cut.length} ${cut.length === 1 ? 'tile' : 'tiles'} with something on ${cut.length === 1 ? 'it' : 'them'} (in red)? Undo brings ${cut.length === 1 ? 'it' : 'them'} back.`, { ok: 'Resize', danger: true });
      resizeAsk.current = null;
      requestDraw();
      if (!ok || defRef.current !== d0) return;
    }
    commit(next, undefined, [r.left, r.top]);
    const v = view.current;
    setView(v.s, v.x - r.left * v.s, v.y - r.top * v.s);
    if (selRef.current) setSel(null);
  };
  /* the map edges (or corner) a point is on: on the line itself, a few pixels out and fewer in, so painting the border
     cells still paints (2D, an editable map) */
  const edgeAt = (e: { clientX: number; clientY: number }): Edges | null => {
    if (!editable || viewingRef.current || ed3.current?.active || !EDGE_TOOLS.has(tool) || rowsModeRef.current) return null;
    const { x, y } = local(e), v = view.current, { w, h } = mapSize(defRef.current);
    const x0 = v.x, y0 = v.y, x1 = v.x + w * v.s, y1 = v.y + h * v.s, OUT = 8, IN = 3;
    if (x < x0 - OUT || x > x1 + OUT || y < y0 - OUT || y > y1 + OUT) return null;
    const l = x <= x0 + IN && x >= x0 - OUT, r = !l && x >= x1 - IN && x <= x1 + OUT;
    const t = y <= y0 + IN && y >= y0 - OUT, b = !t && y >= y1 - IN && y <= y1 + OUT;
    return l || r || t || b ? { l, r, t, b } : null;
  };
  /* Esc while painting or erasing: the drag goes, the map as it was before it, and no undo step left behind */
  const cancelDrag = (): boolean => {
    const a = action.current;
    if (a?.k === 'resize') {
      action.current = null;
      requestDraw();
      return true;
    }
    if (!a || !(a.k === 'paint' || a.k === 'shape' || a.k === 'erase' || a.k === 'erasebox')) return false;
    action.current = null;
    if ((a.k === 'paint' || a.k === 'erase') && groupRef.current === a.group) undoStack.current.pop();
    groupRef.current = null;
    setDef(a.base);
    bump();
    setMsg({ text: 'Cancelled.' });
    return true;
  };
  /* a Pointer click: pick one element, or with Shift add or remove it; empty floor clears the selection */
  const pointerClick = (p: P, shift: boolean, base: Rect | null) => {
    /* (what's locked in the View panel can't be picked) */
    const empty = isEmptyCell(defRef.current, p) || lockedCell(vfRef.current, defRef.current, p);
    groupRef.current = null;
    if (shift) {
      if (empty) return;
      const had = !!base && inSel(p, base);
      setSel(selOf(had ? selCells(base!).filter((c) => !same(c, p)) : [...(base ? selCells(base) : []), p]));
      edSfx.select(!had);
      return;
    }
    if (empty) return setSel(null);
    setSel({ x: p[0], y: p[1], w: 1, h: 1 });
    edSfx.select();
  };
  /* the inspector asked for a map click: a portal's exit, or a button, gate or bomb to link */
  const finishPick = (q: P) => {
    const pk = picking;
    if (!pk) return;
    const d = defRef.current;
    const c = d.tiles[q[1]]?.[q[0]];
    if (same(q, pk.from)) return setPicking(null);
    if (pk.kind === 'pair') {
      /* a portal exit is always one way */
      if (c === 'P') commit(setPortalExit(d, pk.from, q, true));
      else if (c !== 'p') return setMsg({ text: 'Pick a portal, or turn on One way.' });
      else commit(pairPortals(d, pk.from, q));
    } else if (pk.kind === 'addexit') {
      commit(addPortalExit(d, pk.from, q));
    } else if (pk.kind === 'oneway') {
      commit(setPortalExit(d, pk.from, q, true));
    } else {
      const button = pk.kind === 'button' ? q : pk.from, target = pk.kind === 'button' ? pk.from : q;
      if (pk.kind === 'button' && c !== 'x') return setMsg({ text: 'Pick a button.' });
      if (pk.kind === 'target' && !LINK_TARGETS.includes(c ?? '-') && !trackStartsAt(d, q)) return setMsg({ text: 'Pick a gate, bomb, button wall, laser, spike trap or the start of a track.' });
      const linked = (d.links ?? []).some((l) => same(l.button, button) && l.targets.some((t) => same(t, target)));
      if (!linked) commit(toggleLink(d, button, target));
    }
    setPicking(null);
    edSfx.link();
  };
  const upNow = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (pointers.current.size < 2) pinch.current = null;
      return;
    }
    if (tool === 'draw' && !action.current) drawTool.current!.onUp(worldOf(e), e);
    if (tool === 'obj' && !action.current) objTool.current!.onUp(worldOf(e), e);
    if (tool === 'ct' && !action.current) ctTool.current!.onUp(worldOf(e), e);
    if (tool === 'track') trackTool.current!.onUp();
    if (tool === 'race') raceTool.current!.onUp();
    if (tool === 'height') heightTool.current!.onUp();
    if (tool === 'mark') markTool.current!.onUp();
    if (tool === 'art' && action.current?.k !== 'ring') artTool.current!.onUp(worldOf(e), e);
    if (tool === 'decor') decorTool.current!.onUp();
    if (tool === 'hint') hintTool.current!.onUp();
    wbDrag.current = null;
    const a = action.current;
    action.current = null;
    if (!a) return;
    /* a pan ends: the grab cursor goes unless Space still holds it */
    if (a.k === 'pan' && !space.current) wrapRef.current?.classList.remove('panning');
    /* a Ctrl or Cmd click that never moved: the press it was, then this release */
    if (a.k === 'modpend') {
      modReplay.current = true;
      try { downNow(a.e); } finally { modReplay.current = false; }
      return upNow(e);
    }
    if (a.k === 'resize') {
      requestDraw();
      return void applyResize(a.r);
    }
    if (a.k === 'ring') {
      /* one undo step for the whole drag */
      if (a.deg) {
        commitFrom(a.base, defRef.current);
        const b = tool === 'pointer' && selRef.current ? setBox(defRef.current, a.set) : null;
        if (b) {
          const { w, h } = mapSize(defRef.current);
          const x = Math.max(0, Math.floor(b.x0)), y = Math.max(0, Math.floor(b.y0));
          const r: Rect = { x, y, w: Math.max(1, Math.min(w, Math.ceil(b.x1)) - x), h: Math.max(1, Math.min(h, Math.ceil(b.y1)) - y) };
          ringPin.current = { rect: r, set: a.set };
          setSel(r);
        }
        setMsg({ text: `Turned ${a.deg > 0 ? a.deg : `${a.deg}`}° about the up axis.` });
      } else setDef(a.base);
      requestDraw();
      return;
    }
    if (a.k === 'shape') commitFrom(a.base, defRef.current);
    if (a.k === 'erase') groupRef.current = null;
    /* (Alt let go where it was pressed: the eyedropper) */
    if (a.k === 'erasealt') pickAt(a.start);
    if (a.k === 'erasebox') {
      if (!sameMap(a.base, defRef.current)) {
        commitFrom(a.base, defRef.current);
        edSfx.erase();
      } else setDef(a.base);
    }
    if (a.k === 'shape') showPlaced(formCells(a.form, a.start, a.end ?? a.start), a.ch, 'shape');
    if (a.k === 'paint') showPlaced(a.cells, a.ch);
    if (a.k === 'shape') edSfx.put(a.ch);
    else if (a.k === 'paint') groupRef.current = null;
    else if (a.k === 'marquee' && !a.moved) setSel(null);
    else if (a.k === 'marquee' && tool === 'pointer') edSfx.select(!!a.base);
    else if (a.k === 'press') pointerClick(a.start, a.shift, a.base);
    else if (a.k === 'pend') pickUnder(a);
    else if (a.k === 'cyc') cycPick(a);
    else if (a.k === 'move') {
      if (a.moved) {
        dropFloat(false);
        if (a.auto) autoSel.current = paintedSel.current = selRef.current;
      } else {
        cancelFloat();
        /* a Pointer click on one element of a bigger selection picks just that one */
        const r = selRef.current;
        if (a.click && r && (r.w > 1 || r.h > 1)) pointerClick(a.click, false, null);
      }
    }
  };

  /* Touch: a finger waits a moment before it acts, so a second finger can still make it a pinch (nothing painted), a
     long press opens the tile's menu, and a tap places one tile on lifting. Moving past a few pixels starts the stroke
     from where the finger went down. Mouse and pen act at once, as before. */
  const touchPend = useRef<{ e: React.PointerEvent; x: number; y: number; long: number } | null>(null);
  const touchGone = useRef<number | null>(null);
  const onDown = (e: React.PointerEvent) => {
    /* a press on the map leaves any field (the name, a panel's number or dropdown), so the next key is a shortcut */
    const ae = document.activeElement as HTMLElement | null;
    if (ae && ae !== document.body && typingIn(ae)) ae.blur();
    if (e.pointerType !== 'touch' || !editable || pickStartRef.current) return downNow(e);
    const pend = touchPend.current;
    if (pend) {
      /* a second finger: the first one never acted, so this is a pinch */
      clearTimeout(pend.long);
      touchPend.current = null;
      pointers.current.set(pend.e.pointerId, { x: pend.x, y: pend.y });
      return downNow(e);
    }
    if (pointers.current.size) return downNow(e);
    try { canvasRef.current!.setPointerCapture(e.pointerId); } catch { /* capture is a nicety */ }
    const long = window.setTimeout(() => {
      const t = touchPend.current;
      if (!t) return;
      touchPend.current = null;
      touchGone.current = t.e.pointerId;
      const p = cellOf(t.e);
      if (p) openCtx(t.x, t.y, p);
    }, 500);
    touchPend.current = { e, x: e.clientX, y: e.clientY, long };
  };
  const onMove = (e: React.PointerEvent) => {
    const pend = touchPend.current;
    if (touchGone.current === e.pointerId) return;
    if (pend && pend.e.pointerId === e.pointerId) {
      if (Math.hypot(e.clientX - pend.e.clientX, e.clientY - pend.e.clientY) < 8) {
        pend.x = e.clientX;
        pend.y = e.clientY;
        return;
      }
      clearTimeout(pend.long);
      touchPend.current = null;
      downNow(pend.e);
    }
    moveNow(e);
  };
  const onUp = (e: React.PointerEvent) => {
    /* (a stroke's end: its cells were drawn on their own, now the whole picture is drawn again; see buf) */
    requestDraw();
    catchUp();
    if (touchGone.current === e.pointerId) {
      touchGone.current = null;
      return;
    }
    const pend = touchPend.current;
    if (pend && pend.e.pointerId === e.pointerId) {
      clearTimeout(pend.long);
      touchPend.current = null;
      if (e.type === 'pointercancel') return;
      downNow(pend.e);
    }
    upNow(e);
  };
  /* The tile menu: what you can do with the tile under it (picked first, if it isn't already). */
  const openCtx = (x: number, y: number, p: P) => {
    const d = defRef.current, r = selRef.current;
    if (!isEmptyCell(d, p) && !(r && inSel(p, r))) (tool === 'pointer' ? setSel : showAuto)({ x: p[0], y: p[1], w: 1, h: 1 });
    setCtx({ x, y, p });
  };
  /* Select all like this: every tile of the same kind (and material) on this floor, picked with the Pointer */
  /* quick wall selections (editor/wallSelect.tsx): every outer, inner or wall cell on this floor */
  const selectWalls = (kind: WallKind) => {
    const cells = wallCells(defRef.current, kind);
    if (!cells.length) return setMsg({ text: `No ${WALL_KIND_NAME[kind]} on this floor.` });
    cancelFloat();
    if (tool !== 'pointer') setTool('pointer');
    autoSel.current = null;
    setSel(selOf(cells));
    edSfx.select();
    setMsg({ text: `${cells.length} ${WALL_KIND_NAME[kind]} picked.` });
  };
  /* one click: a trim on every outer wall (the map's border), then those walls picked so the trim can be changed */
  const trimOuter = () => {
    const d = defRef.current, cells = wallCells(d, 'outer');
    if (!cells.length) return setMsg({ text: 'No outer walls on this floor.' });
    const st = styleSummary(d, cells);
    commit(setWallStyle(d, cells, { trim: st.trim || 'bevel' }));
    selectWalls('outer');
    setMsg({ text: `Trim on ${cells.length} outer walls. Change it in the inspector.` });
  };
  const selectLike = (p: P) => {
    const d = defRef.current;
    /* on a contraption or a free object: every one of that kind on this layer (their anchors' cells picked, the
       Select filter to Contraptions and objects only) */
    const touch = carryIn(d, { x: p[0], y: p[1], w: 1, h: 1 }, layerRef.current);
    const top = pickStack([p[0] + 0.5, p[1] + 0.5]).find((q) => q.k === 'ct' || q.k === 'obj') ?? (touch?.cts[0] ? { k: 'ct' as const, id: touch.cts[0] } : touch?.objs[0] ? { k: 'obj' as const, id: touch.objs[0] } : undefined);
    if (top && (top.k === 'ct' || top.k === 'obj')) {
      const l = layerRef.current;
      const kind = top.k === 'ct' ? d.contraptions?.find((q) => q.id === top.id)?.kind : d.objects?.find((q) => q.id === top.id)?.kind;
      const list = top.k === 'ct' ? (d.contraptions ?? []).filter((q) => q.kind === kind && (q.layer ?? 0) === l) : (d.objects ?? []).filter((q) => q.kind === kind && (q.layer ?? 0) === l);
      const r = selOf(list.map((q): P => [Math.floor(q.x), Math.floor(q.y)]));
      if (!r) return;
      cancelFloat();
      if (tool !== 'pointer') setTool('pointer');
      autoSel.current = null;
      /* (the filter to Contraptions and objects only, shown on it: the tiles under them stay out) */
      setSelFilter({ pieces: false, floors: false, walls: false, objects: true });
      setSel(r);
      edSfx.select();
      const name = top.k === 'ct' ? (CT[kind as keyof typeof CT]?.name ?? 'contraption') : (OBJ[kind as keyof typeof OBJ]?.name ?? 'object');
      return setMsg({ text: `${list.length} ${name.toLowerCase()}${list.length === 1 ? '' : 's'} picked.` });
    }
    const ch = d.tiles[p[1]]?.[p[0]];
    if (ch === undefined) return setMsg({ text: 'Point at a tile to pick all like it.' });
    /* on floor or empty space: all of it, and the Select filter goes to Floors only, so copy, cut and Delete take that
       floor and nothing else ("copy all floors", "delete all floors") */
    if (isGround(ch)) {
      const cells: P[] = [];
      d.tiles.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === ch) cells.push([x, y]); });
      cancelFloat();
      if (tool !== 'pointer') setTool('pointer');
      autoSel.current = null;
      setSelFilter({ pieces: false, floors: true, walls: false, objects: false });
      setSel(selOf(cells));
      edSfx.select();
      return setMsg({ text: `${cells.length} ${ch === '.' ? 'floor' : 'empty'} tile${cells.length === 1 ? '' : 's'} picked. Select: floors only, so copy, cut and Delete take just ${ch === '.' ? 'the floor' : 'them'}.` });
    }
    const m = matOf(d, ch, p[0], p[1]);
    const cells: P[] = [];
    d.tiles.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === ch && matOf(d, ch, x, y) === m) cells.push([x, y]); });
    cancelFloat();
    if (tool !== 'pointer') setTool('pointer');
    autoSel.current = null;
    setSel(selOf(cells));
    edSfx.select();
    setMsg({ text: `${cells.length} ${(LEGEND[ch]?.name ?? 'tile').toLowerCase()}${cells.length === 1 ? '' : 's'} picked.` });
  };
  const ctxItems = (p: P): (CtxItem | 'sep')[] => {
    const d = defRef.current, r = selRef.current;
    const ch = d.tiles[p[1]]?.[p[0]] ?? '#';
    const picked = !!r && inSel(p, r);
    const pasteClip = readClip() ?? clip;
    const open = ch !== ' ' && !isSolidChar(ch);
    return [
      ...([{ id: 'like', label: 'Select all like this', keys: 'Ctrl+Shift+A', icon: <I.ISelectAll size={15} />, run: () => selectLike(p), tip: 'Picks every tile of this kind and material on the map; on floor, all the floor (Select: floors only)' }]),
      { id: 'pick', label: `Paint with ${LEGEND[CHAR_MAT[ch] ? '#' : ch]?.name.toLowerCase() ?? 'this'}`, keys: 'I', icon: <I.IPick size={15} />, run: () => { pickAt(p); setTool(painterRef.current.kind); }, tip: 'Picks this piece and switches to Paint' },
      'sep',
      { id: 'copy', label: 'Copy', keys: 'Ctrl+C', icon: <IconCopy size={15} />, disabled: !picked, run: () => copy(), tip: 'Copies the picked area, to paste here or in another map' },
      { id: 'cut', label: 'Cut', keys: 'X', icon: <span className="tbe-mi-blank" />, disabled: !picked, run: () => copy(true), tip: 'Copies the picked area and clears it to floor' },
      { id: 'paste', label: 'Paste', keys: 'Ctrl+V', icon: <span className="tbe-mi-blank" />, disabled: !pasteClip, run: () => { hoverRef.current = p; startPaste(pasteClip); }, tip: 'Floats the last copy here; click to place it. A bigger picked area is filled with it' },
      { id: 'dup', label: 'Duplicate', keys: 'Ctrl+D', icon: <span className="tbe-mi-blank" />, disabled: !picked, run: duplicateSel, tip: 'Places a copy of the picked area right beside it' },
      { id: 'turn', label: 'Turn', keys: 'R', icon: <I.ITurnR size={15} />, disabled: !picked, run: () => turn('cw'), tip: 'Turns the picked area a quarter turn right' },
      { id: 'turn-each', label: te('editor.turn.each'), keys: 'Alt+R', icon: <I.ITurnEach size={15} />, disabled: !picked, run: () => turnEach('cw'), tip: te('editor.turn.eachTip') },
      { id: 'flip', label: 'Flip', keys: 'H', icon: <I.IFlipH size={15} />, disabled: !picked, run: () => turn('fx'), tip: 'Flips the picked area left to right' },
      { id: 'flip-y', label: te('editor.turn.flipY'), keys: 'Y', icon: <I.IFlipV size={15} />, disabled: !picked, run: () => turn('fy'), tip: te('editor.turn.flipYTip') },
      { id: 'clear', label: 'Delete', keys: 'Delete', icon: <IconTrash size={15} />, disabled: !picked, danger: true, run: erase, tip: 'Delete: removes what the Select filter takes; when that is nothing, the floor. Delete again for the floor' },
      { id: 'clear-all', label: 'Clear to empty', keys: 'Shift+Delete', icon: <span className="tbe-mi-blank" />, disabled: !picked, danger: true, run: clearArea, tip: 'Clear to empty: removes everything in the area, floor and decoration too' },
      { id: 'fill-floor', label: 'Fill floor', icon: <span className="tbe-mi-blank" />, disabled: !picked, run: fillFloor, tip: 'Fill floor: empty space in the area becomes floor' },
      /* whole rows and columns, here or across the picked area */
      { id: 'rowcol', label: 'Rows and columns', icon: <I.IGrid size={15} />, run: () => {}, tip: 'Insert or delete whole rows and columns here, or across the picked area', sub: [
        { id: 'row-above', label: 'Insert row above', run: () => lineCmd('row', 'before', p), tip: 'An empty row above this one (as many as are picked); everything below moves down' },
        { id: 'row-below', label: 'Insert row below', run: () => lineCmd('row', 'after', p), tip: 'An empty row below this one; everything below moves down' },
        { id: 'col-left', label: 'Insert column left', run: () => lineCmd('col', 'before', p), tip: 'An empty column left of this one; everything right of it moves right' },
        { id: 'col-right', label: 'Insert column right', run: () => lineCmd('col', 'after', p), tip: 'An empty column right of this one; everything right of it moves right' },
        'sep',
        { id: 'row-del', label: 'Delete row', danger: true, run: () => lineCmd('row', 'delete', p), tip: 'Deletes this row (or the picked rows) and moves everything below up. What is on it goes' },
        { id: 'col-del', label: 'Delete column', danger: true, run: () => lineCmd('col', 'delete', p), tip: 'Deletes this column (or the picked columns) and moves everything right of it left. What is on it goes' },
      ] },
      'sep',
      ...(isTouch() ? [] : [{ id: 'play', label: 'Play from here', keys: 'E', icon: <IconPlay size={14} />, disabled: !open, run: () => playFrom(p), tip: 'Try the map with your own ball, starting on this tile' }]),
      { id: 'undo', label: 'Undo', keys: 'Ctrl+Z', icon: <I.IUndo size={15} />, disabled: !undoStack.current.length, run: undo, tip: 'Takes back your last change' },
    ];
  };

  const linkClick = (p: P) => {
    const d = defRef.current;
    const c = d.tiles[p[1]][p[0]];
    if (c === 'x') return setLinkFrom(linkFrom && same(linkFrom, p) ? null : p);
    if (!linkFrom) return setMsg({ text: 'Click a button first, then the gates or bombs it controls.' });
    if (!LINK_TARGETS.includes(c) && !trackStartsAt(d, p)) return setMsg({ text: 'Buttons control gates, bombs, button walls, lasers, spike traps and tracks.' });
    let next = toggleLink(d, linkFrom, p);
    /* symmetry on: the mirrored button gets the mirrored wire too (when both are there and wired the same way) */
    const sm = symmetry(sym, mapSize(d).w, mapSize(d).h), mb = sm.pt(linkFrom), mt = sm.pt(p);
    const wired = (m: MapDef, b0: P, t0: P) => (m.links ?? []).some((l) => same(l.button, b0) && l.targets.some((t) => same(t, t0)));
    if (mb && mt && !(linkFrom as MapCell)[2] && !(p as MapCell)[2] && !same(mb, linkFrom) && !same(mt, p) && !same(mb, p) && d.tiles[mb[1]]?.[mb[0]] === 'x' && LINK_TARGETS.includes(d.tiles[mt[1]]?.[mt[0]] ?? '-') && wired(d, mb, mt) === wired(d, linkFrom, p)) next = toggleLink(next, mb, mt);
    commit(next);
    edSfx.link();
  };
  /* Wire: one tool for every connection. Click a source (a button or a portal), then what it connects to: a button
     wires to gates, bombs and button walls (click again to unwire); a portal pairs with a portal, or gets a one-way
     exit. What to do comes from what you click. */
  const wireClick = (p: P) => {
    const d = defRef.current;
    const c = d.tiles[p[1]][p[0]];
    const from = linkFrom;
    /* (the first end may be on another layer: switch layers mid-wire to link across them) */
    const fc = from ? layerTiles(d, (from as MapCell)[2] ?? 0)[from[1]]?.[from[0]] ?? null : null;
    /* swap pads (shared/teamMech.ts) pair with another swap pad, both ways, like two portals */
    if (c === '-' && fc !== '-') return setLinkFrom(from && same(from, p) ? null : p);
    if (from && fc === '-') {
      if (same(from, p)) return setLinkFrom(null);
      if (c !== '-') return setMsg({ text: 'A swap pad pairs with another swap pad.' });
      commit(pairPortals(d, from, p));
      setLinkFrom(null);
      edSfx.link();
      return;
    }
    if (!from || fc === c && c === 'x' || (fc === 'x' && c === 'p')) {
      if (c === 'x' || c === 'p') return setLinkFrom(from && same(from, p) ? null : p);
      return setMsg({ text: 'Click a button, a portal or a swap pad first, then what it connects to.' });
    }
    if (same(from, p)) return setLinkFrom(null);
    const name = (LEGEND[c]?.name ?? 'that').toLowerCase();
    if (fc === 'x') {
      if (!LINK_TARGETS.includes(c) && !trackStartsAt(d, p)) return setMsg({ text: `Can't wire a button to ${name === 'floor' ? 'the floor' : `a ${name}`}. Buttons control gates, bombs, button walls, lasers, spike traps and tracks (click a track's first point).` });
      return linkClick(p);
    }
    if (fc === 'p') {
      if (c === 'p' || c === 'P') return portalClick(p);
      if (c === 'x') return setLinkFrom(p);
      return setMsg({ text: `Can't wire a portal to ${name === 'floor' ? 'the floor' : `a ${name}`}. Portals lead to a portal or a portal exit.` });
    }
  };
  /* Sign: a click on an open tile puts up a sign there (or picks the one there) and opens it to type in */
  const signClick = (p: P) => {
    const d = defRef.current;
    const k = `${p[0]},${p[1]}`;
    if (d.signs?.[k] === undefined) {
      const c = d.tiles[p[1]]?.[p[0]];
      if (!c || c === ' ' || isSolidChar(c)) return setMsg({ text: 'Signs go on tiles a ball can roll over.', err: true });
      if (Object.keys(d.signs ?? {}).length >= 200) return setMsg({ text: 'A map can have 200 signs.', err: true });
      commit({ ...d, signs: { ...(d.signs ?? {}), [k]: '' } });
      edSfx.link();
    } else edSfx.select();
    showAuto({ x: p[0], y: p[1], w: 1, h: 1 });
  };
  const portalClick = (p: P) => {
    const d = defRef.current;
    /* a portal, then a portal exit: one more one-way exit */
    if (linkFrom && d.tiles[p[1]][p[0]] === 'P') {
      commit(addPortalExit(d, linkFrom, p));
      setLinkFrom(null);
      edSfx.link();
      return;
    }
    if (d.tiles[p[1]][p[0]] !== 'p') return setMsg({ text: 'Click a portal, then the portal or exit it leads to.' });
    if (!linkFrom) return setLinkFrom(p);
    if (same(linkFrom, p)) return setLinkFrom(null);
    /* pairing replaces any one-way trip out of either portal; with symmetry on, the mirrored portals pair too */
    let next = pairPortals(d, linkFrom, p);
    const sm = symmetry(sym, mapSize(d).w, mapSize(d).h), ma = sm.pt(linkFrom), mp = sm.pt(p);
    if (ma && mp && !(linkFrom as MapCell)[2] && !(p as MapCell)[2] && ![linkFrom, p].some((q) => same(q, ma) || same(q, mp)) && d.tiles[ma[1]]?.[ma[0]] === 'p' && d.tiles[mp[1]]?.[mp[0]] === 'p') next = pairPortals(next, ma, mp);
    commit(next);
    setLinkFrom(null);
    edSfx.link();
  };

  /* Scroll on the map (View menu): auto, always pan or always zoom */
  const [scrollMode, setScrollModeState] = useState<ScrollMode>(readScroll);
  const scrollRef = useRef(scrollMode);
  scrollRef.current = scrollMode;
  const setScrollMode = (m: ScrollMode) => {
    setScrollModeState(m);
    try { localStorage.setItem(SCROLL_KEY, m); } catch { /* this visit only */ }
  };
  /* what the last wheel events were taken as, kept for a moment so one gesture (and its momentum) never switches */
  const wheelAs = useRef<{ pan: boolean; at: number } | null>(null);
  /* The wheel over the map: a mouse wheel zooms about the pointer; a trackpad's two-finger scroll pans by exactly what
     the system sends (its own momentum, nothing added); a pinch (a wheel with Ctrl) zooms about the pointer. Only the
     view moves; the next frame draws it. */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      /* only over the map itself: over a panel, flyout or menu floating on it the wheel scrolls that (a pinch there
         zooms nothing, not even the page) */
      const t = e.target as Element | null;
      if (t !== canvasRef.current && !t?.classList?.contains('tbe-mini')) {
        if (e.ctrlKey) e.preventDefault();
        return;
      }
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (!e.ctrlKey) {
        const mode = scrollRef.current, now = performance.now(), last = wheelAs.current;
        const pan = mode !== 'auto' ? mode === 'pan' : last && now - last.at < 400 ? last.pan : looksLikeTrackpad(e);
        wheelAs.current = { pan, at: now };
        if (pan) {
          const v = view.current;
          setView(v.s, v.x - e.deltaX * unit, v.y - e.deltaY * unit);
          return;
        }
      }
      const k = e.ctrlKey ? 0.01 : 0.0018;
      zoomAt(Math.exp(-e.deltaY * unit * k), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    /* Safari's pinch comes as gesture events: zoom with it, and keep the page from zooming */
    let gs = 1;
    const onGesture = (e: Event) => {
      const g = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if ((e.target as Element | null) !== canvasRef.current) return;
      e.preventDefault();
      if (e.type === 'gesturestart') { gs = 1; return; }
      const sc = g.scale ?? 1, r = el.getBoundingClientRect();
      zoomAt(sc / gs, (g.clientX ?? r.left + r.width / 2) - r.left, (g.clientY ?? r.top + r.height / 2) - r.top);
      gs = sc;
    };
    el.addEventListener('gesturestart', onGesture, { passive: false });
    el.addEventListener('gesturechange', onGesture, { passive: false });
    const ro = new ResizeObserver(() => requestDraw());
    ro.observe(el);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGesture);
      el.removeEventListener('gesturechange', onGesture);
      ro.disconnect();
    };
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);

  /* ---------- keyboard ---------- */
  const onKey = (e: KeyboardEvent) => {
    if (playing) return;
    if (e.key === ' ' && !typingIn(e.target)) {
      if (!space.current) {
        space.current = true;
        wrapRef.current?.classList.add('panning');
      }
      e.preventDefault();
      return;
    }
    if (typingIn(e.target)) return;
    if (modal) {
      if (e.key === 'Escape') setModal(null);
      return;
    }
    /* F2: rename the map in place (File > Rename map) */
    if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      return startRename();
    }
    /* Tab: every panel over the map folds away, and back (editor/panelFold.tsx); inside a panel it still moves focus */
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target as Element | null)?.closest?.('.cad-panel, .tbe-insp, .tbe-panel, .tbe-palette')) {
      e.preventDefault();
      return toggleAllPanels();
    }
    if (tool === 'obj' && objTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (tool === 'ct' && ctTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (tool === 'mark' && markTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (tool === 'height' && heightTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (tool === 'race' && raceTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (tool === 'art' && artTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (tool === 'decor' && decorTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (tool === 'hint' && hintTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (tool === 'track' && trackTool.current?.onKey(e)) {
      e.preventDefault();
      /* (Esc with a hazard waiting for its track: back to the tool it came from) */
      if (e.key === 'Escape' && trackBack.current) trackBack.current('');
      return;
    }
    if (tool === 'draw' && drawTool.current?.onKey(e)) {
      e.preventDefault();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
    if (mod && k === 'y') {
      e.preventDefault();
      return redo();
    }
    /* Ctrl/Cmd+S saves the draft now, like Save: never publishes or updates the published map */
    if (mod && k === 's') {
      e.preventDefault();
      void saveManual();
      return;
    }
    /* Ctrl/Cmd+F: search the pieces (on a phone, in the Pieces sheet) */
    if (mod && k === 'f' && editable) {
      e.preventDefault();
      if (layout === 'phone') setSheet('pieces');
      setPalOpenFor(tool);
      requestAnimationFrame(() => palSearchRef.current?.focus());
      return;
    }
    if (e.key === '?') return setModal('help');
    /* Shift+T: the 3D view, to tilt and turn the map (editor/edit3d.tsx; T alone is the Track tool) */
    if (k === 't' && e.shiftKey && !mod && !e.altKey && !e.repeat) return ed3.current!.toggle();
    if (e.code === PLAY_KEY && !mod && !e.altKey && !e.repeat) {
      /* picking where to start: E takes your last spot (or the spawn the first time) */
      if (pickStartRef.current) {
        setPickStart(false);
        return playHere(e.shiftKey ? 'spawn' : 'last');
      }
      /* E asks you to click where to start (E again: your last spot); Shift+E starts at the spawn */
      if (e.shiftKey) return playHere('spawn');
      return askStart();
    }
    if (e.key === 'Escape') {
      if (cancelDrag()) return;
      if (pickStartRef.current) return setPickStart(false);
      if (sheet) return setSheet(null);
      if (floatRef.current) return cancelFloat();
      if (picking) return setPicking(null);
      setSel(null);
      setLinkFrom(null);
      if (tool === 'pick') setToolState(prevTool.current);
      return;
    }
    if (e.key === '+' || (mod && e.key === '=')) {
      e.preventDefault();
      return zoomAt(1.25);
    }
    if (e.key === '-' || (mod && e.key === '-')) {
      e.preventDefault();
      return zoomAt(0.8);
    }
    if (mod && e.key === '0') {
      e.preventDefault();
      return zoomTo(100);
    }
    if ((e.key === '0' && !e.altKey) || (e.code === 'Digit1' && e.shiftKey && !e.altKey)) return fit();
    if (!editable) return;
    if (mod && k === 'c') return copy(false, EDITOR_TABS_LIVE);
    if (mod && k === 'x') {
      /* (several maps at once: the cut event that follows puts it on the system clipboard) */
      if (!EDITOR_TABS_LIVE) e.preventDefault();
      return copy(true, EDITOR_TABS_LIVE);
    }
    if (mod && k === 'v') {
      if (EDITOR_TABS_LIVE) {
        /* the paste event that follows brings the system clipboard (another window or browser); without one, the
           last copy on this device */
        clearTimeout(pasteWait.current);
        pasteArmed.current = Date.now();
        pasteWait.current = window.setTimeout(() => { pasteArmed.current = 0; startPaste(readClip() ?? clip); }, 120);
        return;
      }
      e.preventDefault();
      return startPaste(readClip() ?? clip);
    }
    /* Ctrl/Cmd+Shift+A: every tile like the one pointed at (or picked) */
    if (mod && e.shiftKey && k === 'a') {
      e.preventDefault();
      const r = selRef.current;
      const at = hoverRef.current ?? (r ? selCells(r)[0] : null);
      return at ? selectLike(at) : setMsg({ text: 'Point at a tile to pick all like it.' });
    }
    /* Ctrl/Cmd+N: a map from your default (where the browser lets a page have the key: an installed app, the desktop app) */
    if (mod && !e.shiftKey && !e.altKey && k === 'n' && EDITOR_TABS_LIVE) {
      e.preventDefault();
      return void newFromDefault();
    }
    if (mod && k === 'd') {
      e.preventDefault();
      return duplicateSel();
    }
    if (mod && k === 'a') {
      e.preventDefault();
      cancelFloat();
      if (tool !== 'pointer') setToolState('pointer');
      return setSel({ x: 0, y: 0, w: mapSize(defRef.current).w, h: mapSize(defRef.current).h });
    }
    /* the View panel: Alt+V opens it, Alt+S solos the kind under the pointer (again: back to all) */
    if (e.altKey && !mod && e.code === 'KeyR') { e.preventDefault(); return turnEach(e.shiftKey ? 'ccw' : 'cw'); }
    if (e.altKey && !mod && e.code === 'KeyV') { e.preventDefault(); return setVf({ ...vfRef.current, open: !vfRef.current.open }); }
    if (e.altKey && !mod && e.code === 'KeyS') {
      e.preventDefault();
      const hv = hoverRef.current, dd = defRef.current;
      const onShape = hv && (dd.drawn ?? []).length && resolveDrawn(dd.drawn, mapSize(dd).w, mapSize(dd).h).some((f) => f.closed && f.pts.some((q) => Math.floor(q[0]) === hv[0] && Math.floor(q[1]) === hv[1]));
      const k = tool === 'draw' || onShape ? 'shapes' : hv ? kindOfChar(dd.tiles[hv[1]]?.[hv[0]]) : null;
      const cur = vfRef.current;
      if (!k && !cur.solo) return setMsg({ text: 'Point at something to solo it (Alt+S).' });
      setVf({ ...cur, solo: !k || cur.solo === k ? null : k });
      return setMsg({ text: !k || cur.solo === k ? 'Back to editing everything.' : `Solo: ${VIEW_KINDS.find((x) => x.id === k)!.name}. Alt+S again for everything.` });
    }
    /* Alt+[ and Alt+]: Draw's brush size */
    if (e.altKey && !mod && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
      e.preventDefault();
      const i = PAINT_SIZES.indexOf(painterRef.current.size);
      return setPainter({ ...painterRef.current, size: PAINT_SIZES[Math.max(0, Math.min(PAINT_SIZES.length - 1, i + (e.code === 'BracketRight' ? 1 : -1)))] });
    }
    if (mod || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      return e.shiftKey ? clearArea() : erase();
    }
    if (e.key.startsWith('Arrow') && (selRef.current || floatRef.current)) {
      e.preventDefault();
      const n = e.shiftKey ? 5 : 1;
      const d = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[e.key]!;
      nudge(d[0], d[1]);
      return;
    }
    /* Page Up and Page Down: the layer above or below (multi-layer maps) */
    if ((e.key === 'PageUp' || e.key === 'PageDown') && defRef.current.layers?.length) {
      e.preventDefault();
      const n = defRef.current.layers.length + 1;
      return switchLayer((layerRef.current + (e.key === 'PageUp' ? 1 : -1) + n) % n);
    }
    /* { and } (Shift+[ ]) step through the palette tabs */
    if (e.key === '{' || e.key === '}') {
      const tabs = PAL_TABS_ED;
      const i = Math.max(0, tabs.indexOf(palTab));
      setPalQuery('');
      return setPalTab(tabs[(i + (e.key === '}' ? 1 : -1) + tabs.length) % tabs.length]);
    }
    if ((e.key === '[' || e.key === ']') && tool === 'erase') {
      const i = ERASE_SIZES.indexOf(eraser.size);
      return setEraser({ ...eraser, size: ERASE_SIZES[Math.max(0, Math.min(ERASE_SIZES.length - 1, i + (e.key === ']' ? 1 : -1)))] });
    }
    if (e.key === '[' || e.key === ']') {
      /* (the pieces list's own order and only what it lists in this mode: one step per entry, a family as its member
         used last, material walls skipped; palette.ts stepTile) */
      setTile(stepTile(TILE_ORDER, tile, e.key === ']' ? 1 : -1, palOk, famLast.current));
      if (NO_BRUSH.has(tool)) setTool(painterRef.current.kind);
      return;
    }
    if (TYPED_TILES.has(e.key)) {
      /* (a piece this mode doesn't list: say so and keep the one on the brush) */
      if (!palOk(e.key)) return setMsg({ text: notHere(e.key), err: true });
      setTile(e.key);
      if (NO_BRUSH.has(tool)) setTool(painterRef.current.kind);
      return;
    }
    if (k === 'c') return copy();
    if (k === 'x') return copy(true);
    /* with a curved piece on the brush and nothing picked, R turns the piece */
    const wbk = wallBrushRef.current;
    if (k === 'r' && wbk?.k === 'shape' && !floatRef.current && (!selRef.current || selRef.current === autoSel.current)) {
      setWallBrush({ ...wbk, rot: normRot(wbk.id, wbk.rot + (e.shiftKey ? -1 : 1)) });
      return requestDraw();
    }
    /* painting with a piece that points somewhere (a conveyor, one-way wall, stairs, a ramp or corner) and nothing
       picked: R turns the brush, Shift+R the other way */
    /* a laser or crusher on the brush (the hazards pack): R turns the way new ones face */
    if (k === 'r' && !wbk && !floatRef.current && !NO_BRUSH.has(tool) && TRAP_AIM[tile] !== undefined && (!selRef.current || selRef.current === autoSel.current)) {
      const step = trapDirStep(tile) * (e.shiftKey ? -1 : 1);
      brush.trapDir[tile] = (((brush.trapDir[tile] ?? TRAP_AIM[tile]) + step) % 8 + 8) % 8;
      setMsg({ text: `New ${LEGEND[tile].name.toLowerCase()}s face ${'→↘↓↙←↖↑↗'[brush.trapDir[tile]]}. Click one again to turn it.` });
      return requestDraw();
    }
    if (k === 'r' && !wbk && !floatRef.current && !NO_BRUSH.has(tool) && turnsWithR(tile) && (!selRef.current || selRef.current === autoSel.current)) {
      setTile(turnTile(tile, e.shiftKey ? 'ccw' : 'cw'));
      return requestDraw();
    }
    /* a piece with a choice that doesn't point (whose team, how it starts, its color) on the brush and nothing picked:
       R switches it before you place it, Shift+R the other way */
    if (k === 'r' && !wbk && !floatRef.current && !NO_BRUSH.has(tool) && memberStep(tile, 1) !== tile && (!selRef.current || selRef.current === autoSel.current)) {
      const next = memberStep(tile, e.shiftKey ? -1 : 1);
      setTile(next);
      setMsg({ text: `${FAMILY_OF[next].name}: ${FAMILY_OF[next].members.find(([c]) => c === next)?.[1]}.` });
      return requestDraw();
    }
    /* a low wall on the brush and nothing picked: it has no way of its own (each is a whole-tile box in play); it joins the
       low walls beside it, across or down (game/lowWallArms.ts), so a line painted down is a low wall turned */
    if (k === 'r' && !wbk && !floatRef.current && !NO_BRUSH.has(tool) && tile === LOW_WALL && !selRef.current) return setMsg({ text: 'A low wall joins the low walls beside it. Paint a line down to turn it.' });
    if (k === 'r') return turn(e.shiftKey ? 'ccw' : 'cw');
    /* Shift+H: the Height tool (H flips) */
    if (k === 'h' && e.shiftKey && !mod && !e.altKey) return setTool('height');
    if (k === 'h') return turn('fx');
    if (k === 'y') return turn('fy');
    if (k === 'g') return setGrid((g) => !g);
    if (k === 'o' && e.shiftKey && !mod && !e.altKey) return setTool('decor');
    if (k === 'k' && e.shiftKey && !mod && !e.altKey) return setTool('hint');
    if (k === 'o') return setKeep(!keep);
    if (e.key === '\\') return togglePanel();
    if (k === 'm') return cycleSym();
    if (k === 'i') {
      if (hoverRef.current) return pickAt(hoverRef.current);
      return setTool('pick');
    }
    /* Shift+B: the Map art tool (every letter is taken; B paints tiles, Shift+B paints art) */
    if (MAP_ART_ON && k === 'b' && e.shiftKey && !mod && !e.altKey) return setTool('art');
    /* Shift+U: Outline (U is Box) */
    const t = k === 'u' && e.shiftKey ? 'outline' : TOOL_BY_KEY[k];
    if (t) {
      if (floatRef.current && t !== 'pointer') cancelFloat();
      setTool(t);
    }
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  /* Several maps at once: copies go on the system clipboard (a TagBalls type and text, editor/clipText.ts) and a paste
     takes it from there, so a copy pastes into another tab, window or browser; the last copy also stays on this device
     (CLIP_KEY), which other tabs pick up as it changes. */
  const startPasteRef = useRef(startPaste);
  startPasteRef.current = startPaste;
  useEffect(() => {
    if (!EDITOR_TABS_LIVE) return;
    const inEditor = (t: EventTarget | null) => !typingIn(t) && !typingIn(document.activeElement) && !document.querySelector('.tbe-modal');
    const put = (e: ClipboardEvent) => {
      const c = sysClip.current;
      if (!c || Date.now() - c.at > 1500 || !inEditor(e.target) || !e.clipboardData) return;
      e.clipboardData.setData('text/plain', clipText(c.clip));
      e.clipboardData.setData(CLIP_MIME, clipJson(c.clip));
      e.preventDefault();
    };
    const paste = (e: ClipboardEvent) => {
      if (!inEditor(e.target) || Date.now() - pasteArmed.current > 1000) return;
      pasteArmed.current = 0;
      clearTimeout(pasteWait.current);
      e.preventDefault();
      startPasteRef.current(clipFromData(e.clipboardData) ?? readClip());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === CLIP_KEY) setClip(readClip());
      else if (e.key === CLIP_HISTORY_KEY) setClipHistory(readClipHistory());
    };
    document.addEventListener('copy', put);
    document.addEventListener('cut', put);
    document.addEventListener('paste', paste);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('copy', put);
      document.removeEventListener('cut', put);
      document.removeEventListener('paste', paste);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  /* a dropdown picked in a panel lets go of the keyboard, so letters go back to being tool keys (a focused dropdown
     would take them as a jump to an option) */
  useEffect(() => {
    const changed = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t?.tagName === 'SELECT' && t.closest('.tbe') && !t.closest('.tbe-modal')) (t as HTMLSelectElement).blur();
    };
    window.addEventListener('change', changed, true);
    return () => window.removeEventListener('change', changed, true);
  }, []);
  useEffect(() => {
    /* (a key during a stroke: the editor catches up first, so the key acts on the map as it is now) */
    const down = (e: KeyboardEvent) => {
      if (strokeLag.current) flushSync(catchUp);
      keyRef.current(e);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        space.current = false;
        wrapRef.current?.classList.remove('panning');
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  /* ---------- drawing ---------- */
  /* (`patched`: cells were redrawn on their own during a stroke (editor/bufPatch.ts); the whole picture is drawn
     again once the stroke ends, so art far away that the edit changed catches up) */
  const buf = useRef<{ parsed: ParsedMap; P: number; x0: number; y0: number; x1: number; y1: number; c: HTMLCanvasElement; patched?: boolean; dk?: string } | null>(null);
  /* Multi-layer maps: what the canvas shows besides the layer you edit. On a floor (or the ground), the floors below
     faded under it (through its open air) and the floors above as a faint roof over it; on a plane, only the plane. */
  /* View › Show other floors: the floors above and below, faint (on), or only the layer you edit (off) */
  const [otherFloors, setOtherFloorsState] = useState(() => { try { return localStorage.getItem('tb.editor.otherFloors') !== 'off'; } catch { return true; } });
  const setOtherFloors = (on: boolean) => {
    setOtherFloorsState(on);
    try { localStorage.setItem('tb.editor.otherFloors', on ? 'on' : 'off'); } catch { /* this visit */ }
  };
  const layerArt = useMemo<LayerArt | null>(() => {
    if (!canon.layers?.length) return null;
    /* one layer on its own, with its own free objects (layerDef leaves every layer's out: without them, pieces placed on
       a multi-layer map only showed while the Free objects tool was up) */
    const one = (d: MapDef, i: number) => {
      try {
        const objs = (d.objects ?? []).filter((o) => (o.layer ?? 0) === i).map((o) => { const c = { ...o }; delete c.layer; return c; });
        return parseMap({ ...layerDef(d, i), objects: objs.length ? objs : undefined });
      } catch {
        return null;
      }
    };
    const active = one(def, 0);
    if (!active) return null;
    /* the tops of stairs up from below and the feet of stairs down from above, drawn on this layer */
    STAIR_ENDS.set(active, stairEnds((i) => (i === 0 ? canon.tiles : canon.layers?.[i - 1]?.tiles), layer));
    const kinds = ['floor', ...canon.layers.map((L) => L.kind)];
    if (kinds[layer] === 'plane') return { active, air: false, under: [], over: [] };
    const stack = kinds.map((_, i) => i).filter((i) => kinds[i] === 'floor');
    const list = (f: (i: number) => boolean) => stack.filter(f).map((i) => one(canon, i)).filter((x): x is ParsedMap => !!x);
    if (!otherFloors) return { active, air: layer > 0, under: [], over: [] };
    return { active, air: layer > 0, under: list((i) => i < layer), over: list((i) => i > layer) };
  }, [canon, def, layer, otherFloors]);
  /* (the cached map art is the layer view's: a new view draws anew) */
  useEffect(() => { buf.current = null; requestDraw(); }, [layerArt, requestDraw]);
  const layerArtRef = useRef(layerArt);
  /* the 3D edit view follows the map, the layer and View › Show other floors */
  ed3.current.sync(canon, layer, otherFloors);
  layerArtRef.current = layerArt;
  /* the inspector names a cell's layer as the map does (its number there is this view's) */
  setInspectorLayerNames((l) => layerLabel(canon, swapIdx(l, layer)));
  const mini = useRef<{ parsed: ParsedMap; c: HTMLCanvasElement; s: number; P: number; patched?: boolean } | null>(null);
  /* Per section, on a big map (more than SETTLE_CELLS tiles): an edit, an undo or a redo draws only the cells it changed
     into the map picture and the minimap (editor/bufPatch.ts), and the pictures are drawn again whole once edits pause,
     in bands of BAND_TILES tiles, a few a frame, so no click waits on the whole map (a whole redraw of a 739 by 505 map
     was about 250 ms on every click and every undo). The bands draw the same as a whole redraw: each is a patch of its
     rows with the margin a patch keeps. */
  const settle = useRef({ timer: 0, raf: 0 });
  useEffect(() => () => { clearTimeout(settle.current.timer); cancelAnimationFrame(settle.current.raf); }, []);
  const settleLater = () => {
    const st = settle.current;
    clearTimeout(st.timer);
    cancelAnimationFrame(st.raf);
    st.timer = window.setTimeout(function go() {
      if (action.current) {
        st.timer = window.setTimeout(go, SETTLE_DRAW_MS);
        return;
      }
      type Pic = { parsed: ParsedMap; c: HTMLCanvasElement; P: number; patched?: boolean };
      const tasks: { own: Pic; ok: () => boolean; run: () => void }[] = [];
      const bands = (own: Pic, ok: () => boolean, pic: TileRegion, feats: boolean) => {
        const m = own.parsed;
        const rows = Math.max(4, Math.floor(BAND_TILES / Math.max(1, pic.x1 - pic.x0)));
        const extra = feats ? (pg: CanvasRenderingContext2D, r: TileRegion) => { for (const f of m.features) if (f.x >= pic.x0 - 1 && f.y >= pic.y0 - 1 && f.x <= pic.x1 && f.y <= pic.y1 && featNear(f, r)) drawFeatureEd(pg, f); } : undefined;
        for (let y = pic.y0; y < pic.y1; y += rows) {
          const box = { x0: pic.x0, y0: y, x1: pic.x1, y1: Math.min(pic.y1, y + rows) };
          tasks.push({ own, ok: () => ok() && own.parsed === m, run: () => patchPicture(own.c, pic, own.P, m, box, false, extra) });
        }
      };
      const b = buf.current, mc = mini.current;
      if (b?.patched) bands(b, () => buf.current === b, b, true);
      if (mc?.patched) bands(mc, () => mini.current === mc, { x0: 0, y0: 0, x1: mc.parsed.w, y1: mc.parsed.h }, false);
      const done = new Set<Pic>();
      const run = () => {
        /* (an edit meanwhile patches and starts this again; a picture drawn anew meanwhile needs none) */
        if (action.current) return;
        const t0 = performance.now();
        while (tasks.length && performance.now() - t0 < 8) {
          const t = tasks.shift()!;
          if (!t.ok()) continue;
          t.run();
          done.add(t.own);
        }
        if (tasks.length) {
          st.raf = requestAnimationFrame(run);
          return;
        }
        for (const o of done) o.patched = false;
        requestDraw();
      };
      st.raf = requestAnimationFrame(run);
    }, SETTLE_DRAW_MS);
  };
  const draw = () => {
    const el = wrapRef.current, m = parsedRef.current;
    /* 3D (editor/edit3d.tsx): the overlays below are drawn the same way, in tiles, into the picture the 3D view lays
       on the edited floor; the map itself is the 3D view's */
    const e3 = m && ed3.current!.active ? ed3.current!.overlayFor(m, grid) : null;
    const c = e3 ? e3.can : canvasRef.current;
    if (!c || !el || !m) return;
    const dpr = e3 ? e3.dpr : Math.min(2, window.devicePixelRatio || 1);
    const W = e3 ? e3.W : el.clientWidth, H = e3 ? e3.H : el.clientHeight;
    if (!W || !H) return;
    if (!e3 && (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr))) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      c.style.width = `${W}px`;
      c.style.height = `${H}px`;
    }
    if (fitPending.current && !e3) {
      fitPending.current = false;
      const s = fitScale();
      view.current = { s, x: Math.round((W - m.w * s) / 2), y: Math.round((H - m.h * s) / 2) };
      setZoomPct(Math.round((s / 24) * 100));
    }
    const { s, x: ox, y: oy } = e3 ?? view.current;
    const g = c.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    /* (a dash left set by last frame's overlays would dash this frame's lines) */
    g.setLineDash([]);
    g.clearRect(0, 0, c.width, c.height);
    const vx0 = Math.max(0, Math.floor(-ox / s)), vy0 = Math.max(0, Math.floor(-oy / s));
    const vx1 = Math.min(m.w, Math.ceil((W - ox) / s)), vy1 = Math.min(m.h, Math.ceil((H - oy) / s));
    /* frame and shadow */
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!e3) {
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(ox - 2, oy + 6, m.w * s + 4, m.h * s + 10);
      g.strokeStyle = '#2f3c60';
      g.lineWidth = 1;
      g.strokeRect(ox - 0.5, oy - 0.5, m.w * s + 1, m.h * s + 1);
    }
    if (!e3 && vx1 > vx0 && vy1 > vy0) {
      let P = Math.max(1, Math.round(s * dpr));
      const area = (vx1 - vx0) * (vy1 - vy0) * 2.25;
      P = Math.max(1, Math.min(P, Math.floor(Math.sqrt(1.6e7 / area)), Math.floor(8000 / (1.5 * Math.max(vx1 - vx0, vy1 - vy0)))));
      let b = buf.current;
      const dmod = (tool === 'decor' || !!defRef.current.art?.decor?.items?.length) && !mapDecorOff(defRef.current) ? toolMods.decor?.DM ?? null : null;
      const dk = dmod ? `${JSON.stringify(defRef.current.art?.decor ?? null)}${COLORS.floorA}${COLORS.wall}` : '';
      if (b && (b.dk ?? '') !== dk) b = null;
      const sectioned = m.w * m.h > SETTLE_CELLS && !dmod;
      /* painting: only the changed cells are drawn again while the stroke lasts */
      if (b && b.parsed !== m && b.P === P && vx0 >= b.x0 && vy0 >= b.y0 && vx1 <= b.x1 && vy1 <= b.y1 && !layerArtRef.current) {
        const box = action.current || sectioned ? changedBox(b.parsed.def, m.def) : null;
        if (box === 'same') b.parsed = m;
        else if (box) {
          const pic = b;
          patchPicture(b.c, pic, P, m, box, false, (pg, r) => { for (const f of m.features) if (f.x >= pic.x0 - 1 && f.y >= pic.y0 - 1 && f.x <= pic.x1 && f.y <= pic.y1 && featNear(f, r)) drawFeatureEd(pg, f); });
          b.parsed = m;
          b.patched = true;
          if (sectioned) settleLater();
        }
      }
      /* (zooming: the picture we have, scaled, while it still covers the view; sharp again a moment after) */
      const zooming = !!b && b.P !== P && b.parsed === m && !b.patched && performance.now() - zoomedAt.current < ZOOM_REST_MS && vx0 >= b.x0 && vy0 >= b.y0 && vx1 <= b.x1 && vy1 <= b.y1;
      if (zooming) {
        clearTimeout(zoomRest.current);
        zoomRest.current = window.setTimeout(requestDraw, ZOOM_REST_MS);
      }
      if (!b || (!zooming && (b.parsed !== m || b.P !== P || vx0 < b.x0 || vy0 < b.y0 || vx1 > b.x1 || vy1 > b.y1 || (b.patched && !action.current && !sectioned)))) {
        const mx = Math.ceil((vx1 - vx0) * 0.25) + 2, my = Math.ceil((vy1 - vy0) * 0.25) + 2;
        const x0 = Math.max(0, vx0 - mx), y0 = Math.max(0, vy0 - my), x1 = Math.min(m.w, vx1 + mx), y1 = Math.min(m.h, vy1 + my);
        const bc = b?.c ?? document.createElement('canvas');
        bc.width = (x1 - x0) * P;
        bc.height = (y1 - y0) * P;
        const bg = bc.getContext('2d')!;
        const la = layerArtRef.current;
        if (!la) {
          if (dmod) drawStaticDecor(bg, m, P, false, { x0, y0, x1, y1 }, dmod);
          else drawStatic(bg, m, P, false, { x0, y0, x1, y1 });
          bg.setTransform(P, 0, 0, P, -x0 * P, -y0 * P);
          for (const f of m.features) if (f.x >= x0 - 1 && f.y >= y0 - 1 && f.x <= x1 && f.y <= y1) drawFeatureEd(bg, f);
        } else drawLayered(bg, la, P, { x0, y0, x1, y1 });
        b = buf.current = { parsed: m, P, x0, y0, x1, y1, c: bc, dk };
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.imageSmoothingEnabled = true;
      g.drawImage(b.c, (ox + b.x0 * s) * dpr, (oy + b.y0 * s) * dpr, (b.x1 - b.x0) * s * dpr, (b.y1 - b.y0) * s * dpr);
      /* solo (View panel): everything that isn't the solo'd kind is dimmed */
      const vfn = vfRef.current;
      if (vfn.solo) {
        g.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr);
        g.fillStyle = 'rgba(8,11,22,0.62)';
        g.beginPath();
        const dd = defRef.current;
        for (let y = vy0; y < vy1; y++) for (let x = vx0; x < vx1; x++) if (isDimmed(vfn, kindOfChar(dd.tiles[y]?.[x]))) g.rect(x, y, 1, 1);
        g.fill();
        if (vfn.solo !== 'shapes' && !isHidden(vfn, 'shapes')) {
          g.beginPath();
          for (const f of resolveDrawn(dd.drawn, m.w, m.h)) {
            if (!f.closed) continue;
            for (const r of [f.pts, ...(f.holes ?? [])]) { g.moveTo(r[0][0], r[0][1]); for (const q of r.slice(1)) g.lineTo(q[0], q[1]); g.closePath(); }
          }
          g.fill('evenodd');
        }
      }
    }
    /* map art (game/mapArt.ts), floor art first, each layer's picture kept until it changes; the Map art tool draws
       the pieces it's moving itself */
    const artNow = artView.current!;
    artNow.setArt(defRef.current.art, m.w, m.h);
    if (artNow.has && !e3) {
      const at = artTool.current, live = tool === 'art' && !!at?.moving && !!at.layer();
      const ao = { S: s * dpr, sx: ox * dpr, sy: oy * dpr, W: c.width, H: c.height, t: tool === 'art' && at?.playing ? performance.now() / 1000 : 0, fx: true, floor: layerRef.current, layered: !!defRef.current.layers?.length, mask: m, skip: live ? { id: at!.layer()!.id, set: new Set(at!.sel) } : null, eager: true };
      for (const place of ['under', 'over', 'sky'] as const) artNow.draw(g, place, ao);
      if (tool === 'art' && at?.playing) requestDraw();
    }
    /* overlays, in tile units */
    g.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr);
    const px = 1 / s;
    const d = defRef.current;
    /* (3D: the grid is its own picture, edit3d.tsx overlayFor) */
    if (grid && s >= 7 && !e3) {
      g.strokeStyle = 'rgba(255,255,255,0.075)';
      g.lineWidth = px;
      g.beginPath();
      for (let x = vx0; x <= vx1; x++) { g.moveTo(x, vy0); g.lineTo(x, vy1); }
      for (let y = vy0; y <= vy1; y++) { g.moveTo(vx0, y); g.lineTo(vx1, y); }
      g.stroke();
    }
    /* map hints (hintTool.tsx): with every tool, still, as players see them */
    { const hm = toolMods.hint, hs = hm && !e3 ? hm.hintsFor(d) : null; if (hm && hs) hm.drawHints(g, hs, { t: 0, bob: false, part: 'all', view: { x0: vx0, y0: vy0, x1: vx1, y1: vy1 } }); }
    /* curved piece and wall style brushes, and the Draw wall tool */
    drawWallOverlay(g, px, { def: d, brush: isPaintTool(tool) ? wallBrushRef.current : null, hover: hoverRef.current, draw: null });
    if (tool === 'draw' && drawTool.current) toolMods.draw?.drawCadOverlay(g, px, d, drawTool.current);
    if (tool === 'obj' && objTool.current) toolMods.obj?.drawObjOverlay(g, px, d, objTool.current);
    /* tracks: faint with every tool, with their points in the Track tool */
    drawTrackOverlay(g, px, d, tool === 'track' ? trackTool.current : null);
    /* a Race map's course: numbered lines with every tool, handles in the Race course tool */
    /* (a map that isn't a race any more shows its course faded, as not in play, and the Pointer doesn't pick it; the
       Race course tool shows it in full) */
    /* the Height tool: the map tinted by height, the brush or the shape's box */
    if (tool === 'height') drawHeightOverlay(g, px, d, heightTool.current, { x0: vx0, y0: vy0, x1: vx1, y1: vy1 });
    if (d.mode === 'race' || tool === 'race') drawRaceOverlay(g, px, d, tool === 'race' ? raceTool.current : null);
    else if (d.race?.lines?.length) { g.save(); g.globalAlpha = 0.3; drawRaceOverlay(g, px, d, null); g.restore(); }
    /* a mini-game map's Mode pieces (markTool.tsx): with every tool, the cursor's piece in the Mode pieces tool */
    if (d.mode === 'mini' || d.marks?.length) drawMarkOverlay(g, px, d, tool === 'mark' ? markTool.current : null);
    /* the Map art tool: what's being drawn, the picked pieces and their handles */
    if (tool === 'art' && artTool.current) toolMods.art?.drawArtOverlay(g, px, artTool.current, s * dpr);
    if (tool === 'decor' && decorTool.current) toolMods.decor?.drawDecorOverlay(g, px, decorTool.current);
    if (tool === 'hint' && hintTool.current) toolMods.hint?.drawHintOverlay(g, px, hintTool.current);
    /* contraptions (shared/contraptions.ts): drawn with every tool, at their start (or turning, with the preview), and
       their handles in the Contraptions tool (on the ground: a multi-layer map's other layers don't show them) */
    drawCtMap(g, canonNow(), layerRef.current, ctTool.current, false);
    if (tool === 'ct' && ctTool.current) toolMods.ct?.drawCtOverlay(g, px, d, ctTool.current);
    /* what a Pointer click would pick */
    const hp = hoverPick.current;
    if (hp) {
      g.save();
      g.strokeStyle = 'rgba(255,210,63,0.9)';
      g.lineWidth = Math.max(0.04, 2 * px);
      g.setLineDash([5 * px, 3 * px]);
      g.beginPath();
      const poly = (pts: [number, number][], close: boolean) => { pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); if (close) g.closePath(); };
      if (hp.k === 'obj') {
        const o = d.objects?.find((q) => q.id === hp.id);
        if (o) { const r = resolveObj(o); if (OBJ[o.kind]?.size?.line) poly(railPoints(r), false); else poly(objCorners(r, 0.08), true); }
      } else if (hp.k === 'ct') {
        const c = canonNow().contraptions?.find((q) => q.id === hp.id);
        if (c) { if (c.kind === 'bridge') poly([[c.x, c.y], [c.ex ?? c.x, c.ey ?? c.y]], false); else g.arc(c.x, c.y, 0.7, 0, Math.PI * 2); }
      } else if (hp.k === 'track') {
        const t = d.tracks?.find((q) => q.id === hp.id);
        if (t) poly(t.pts, !!t.loop);
      } else if (hp.k === 'race') {
        const ln = d.race?.lines[hp.i];
        if (ln) poly([[ln[0], ln[1]], [ln[2], ln[3]]], false);
      } else if (hp.k === 'mark') {
        const mk = d.marks?.[hp.i];
        if (mk) { if (mk.w || mk.h) g.rect(mk.x - (mk.w ?? 1) / 2, mk.y - (mk.h ?? 1) / 2, mk.w ?? 1, mk.h ?? 1); else g.arc(mk.x, mk.y, 0.55, 0, Math.PI * 2); }
      } else if (hp.k === 'draw') {
        const n = d.drawn?.[hp.i];
        if (n) for (const f of resolveNode(n, mapSize(d))) { poly(f.pts, !!f.closed); for (const hh of f.closed ? f.holes ?? [] : []) poly(hh, true); }
      } else if (hp.k === 'art') {
        const it = d.art?.layers.find((q) => q.id === hp.layer)?.items[hp.i];
        if (it) { const b = itemBounds(it, false); g.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); }
      } else g.rect(hp.x + 0.04, hp.y + 0.04, 0.92, 0.92);
      g.stroke();
      g.restore();
    }
    /* the ball pit's balls where the map starts them, and the rim that holds them (pitArt.ts; on the ground) */
    if (!layerRef.current && hasPit(m)) {
      drawPit(g, m, undefined, (x, y) => x > vx0 - 1 && x < vx1 + 1 && y > vy0 - 1 && y < vy1 + 1, false);
      drawPitRimLines(g, m, px);
    }
    /* stairs that lead nowhere (no floor above, or a wall where they come out): an amber mark in the corner */
    for (const q of stairWarn.current) {
      if (q.x < vx0 - 1 || q.x > vx1 || q.y < vy0 - 1 || q.y > vy1) continue;
      g.save();
      g.fillStyle = '#ffb020';
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = Math.max(0.03, px);
      g.beginPath();
      g.arc(q.x + 0.22, q.y + 0.22, 0.17, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = '#1b1300';
      g.fillRect(q.x + 0.2, q.y + 0.11, 0.04, 0.13);
      g.fillRect(q.x + 0.2, q.y + 0.27, 0.04, 0.04);
      g.restore();
    }
    /* signs: a small board on a post in the tile's corner; an empty one is dimmed */
    for (const [k, t] of Object.entries(isHidden(vfRef.current, 'signs') ? {} : d.signs ?? {})) {
      const [sx, sy] = k.split(',').map(Number);
      if (sx < vx0 - 1 || sx > vx1 || sy < vy0 - 1 || sy > vy1) continue;
      g.save();
      g.globalAlpha = t.trim() ? 1 : 0.5;
      g.fillStyle = '#6b4a2b';
      g.fillRect(sx + 0.66, sy + 0.38, 0.06, 0.5);
      g.fillStyle = '#f3e3b5';
      g.strokeStyle = '#6b4a2b';
      g.lineWidth = Math.max(0.03, px);
      g.beginPath();
      g.roundRect(sx + 0.45, sy + 0.12, 0.48, 0.32, 0.06);
      g.fill();
      g.stroke();
      g.fillStyle = '#6b4a2b';
      g.fillRect(sx + 0.52, sy + 0.21, 0.34, 0.04);
      g.fillRect(sx + 0.52, sy + 0.31, 0.22, 0.04);
      g.restore();
    }
    const hl = tool === 'wire' && linkFrom;
    /* multi-layer maps: a wire to another layer runs to where its end is there, which gets that layer's name */
    const offL = (p: P) => (p as MapCell)[2] ?? 0;
    const farEnds: P[] = [];
    const far = (a: P, b: P) => {
      if (offL(a) && offL(b)) return false;
      if (offL(a)) farEnds.push(a);
      if (offL(b)) farEnds.push(b);
      return true;
    };
    /* wires and portal pairs (game/linkDraw.ts, as the map viewer draws them), hidden or dimmed in the View panel */
    if (!isHidden(vfRef.current, 'wires')) {
      g.save();
      if (isDimmed(vfRef.current, 'wires')) g.globalAlpha = 0.25;
      drawLinks(g, px, d, { far, from: hl ? linkFrom : null });
      g.restore();
    }
    /* a wire's first end left on another layer: marked where it is, with its layer's name */
    if (linkFrom && offL(linkFrom)) farEnds.push(linkFrom);
    if (farEnds.length) {
      const cn = canonNow();
      g.save();
      g.font = `700 ${11 * px}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const e of farEnds) {
        const label = layerLabel(cn, swapIdx(offL(e), layerRef.current));
        g.strokeStyle = e === linkFrom ? '#ffffff' : 'rgba(180,140,255,0.95)';
        g.lineWidth = Math.max(0.05, 1.5 * px);
        g.setLineDash([3 * px, 3 * px]);
        g.strokeRect(e[0] + 0.12, e[1] + 0.12, 0.76, 0.76);
        g.setLineDash([]);
        const tw = g.measureText(label).width + 10 * px;
        g.fillStyle = 'rgba(12,17,31,0.92)';
        g.beginPath();
        g.roundRect(e[0] + 0.5 - tw / 2, e[1] - 16 * px, tw, 15 * px, 5 * px);
        g.fill();
        g.fillStyle = '#e6dcff';
        g.fillText(label, e[0] + 0.5, e[1] - 8.5 * px);
      }
      g.restore();
    }
    if (sym !== 'none') {
      g.strokeStyle = 'rgba(255,210,63,0.45)';
      g.lineWidth = 1.5 * px;
      g.setLineDash([6 * px, 5 * px]);
      g.beginPath();
      g.moveTo(m.w / 2, 0);
      g.lineTo(m.w / 2, m.h);
      if (sym === 'rotate') {
        g.moveTo(0, m.h / 2);
        g.lineTo(m.w, m.h / 2);
      }
      g.stroke();
      g.setLineDash([]);
    }
    /* the bot playtest's heatmap, unused floor and stuck spots, while "Show on map" is on */
    drawBotPlaytestOverlay(g, px, m.w, m.h);
    /* Play here: the last run's path and where the next one starts */
    drawPlayTrail(g, playTrailRef.current);
    /* one picked fan, spring or cannon: what it does (editor/pieceReach.ts) */
    if (selRef.current && (tool === 'pointer' || selRef.current === autoSel.current)) drawPieceReach(g, m, selRef.current, px);
    drawPlayStart(g, pickStartRef.current && hoverRef.current ? { ...playStartRef.current, cell: hoverRef.current } : playStartRef.current);
    /* problems: steady marks while the Check tab is open, a pulse after clicking one */
    const now = performance.now();
    const fl = flash && flash.until > now ? flash : null;
    if (tab === 'check' || fl) {
      const pulse = fl ? 0.5 + 0.5 * Math.sin(now / 110) : 0;
      const cells = fl ? fl.cells : errors.flatMap((p) => p.cells);
      g.strokeStyle = `rgba(255,77,109,${fl ? 0.6 + 0.4 * pulse : 0.9})`;
      g.lineWidth = Math.max(0.08, 2.5 * px);
      for (const [x, y] of cells) {
        const r = 0.62 + (fl ? pulse * 0.35 : 0);
        g.beginPath();
        g.arc(x + 0.5, y + 0.5, r, 0, Math.PI * 2);
        g.stroke();
      }
      if (fl) requestDraw();
    }
    const f = floatRef.current;
    const antsLive = now - lastInput.current < ANTS_REST_MS;
    if (antsLive) antsClock.current = now;
    const antsAt = antsClock.current;
    const ants = (r: Rect, color: string) => {
      g.lineWidth = 1.5 * px;
      g.strokeStyle = 'rgba(0,0,0,0.85)';
      g.setLineDash([]);
      g.strokeRect(r.x, r.y, r.w, r.h);
      g.strokeStyle = color;
      g.setLineDash([5 * px, 4 * px]);
      g.lineDashOffset = -((antsAt / 60) % 9) * px;
      g.strokeRect(r.x, r.y, r.w, r.h);
      g.setLineDash([]);
      g.lineDashOffset = 0;
    };
    if (f) {
      g.fillStyle = 'rgba(255,210,63,0.08)';
      g.fillRect(f.x, f.y, f.clip.w, f.clip.h);
      ants({ x: f.x, y: f.y, w: f.clip.w, h: f.clip.h }, '#ffd23f');
    } else if (sel?.cells) {
      /* picked cells: each one tinted, ants around the outside of the group */
      const has = new Set(sel.cells.map((c) => `${c[0]},${c[1]}`));
      g.fillStyle = 'rgba(63,167,255,0.16)';
      g.beginPath();
      for (const [cx, cy] of sel.cells) {
        const x = sel.x + cx, y = sel.y + cy;
        g.rect(x, y, 1, 1);
        if (!has.has(`${cx},${cy - 1}`)) { g.moveTo(x, y); g.lineTo(x + 1, y); }
        if (!has.has(`${cx},${cy + 1}`)) { g.moveTo(x, y + 1); g.lineTo(x + 1, y + 1); }
        if (!has.has(`${cx - 1},${cy}`)) { g.moveTo(x, y); g.lineTo(x, y + 1); }
        if (!has.has(`${cx + 1},${cy}`)) { g.moveTo(x + 1, y); g.lineTo(x + 1, y + 1); }
      }
      g.fill();
      g.beginPath();
      for (const [cx, cy] of sel.cells) {
        const x = sel.x + cx, y = sel.y + cy;
        if (!has.has(`${cx},${cy - 1}`)) { g.moveTo(x, y); g.lineTo(x + 1, y); }
        if (!has.has(`${cx},${cy + 1}`)) { g.moveTo(x, y + 1); g.lineTo(x + 1, y + 1); }
        if (!has.has(`${cx - 1},${cy}`)) { g.moveTo(x, y); g.lineTo(x, y + 1); }
        if (!has.has(`${cx + 1},${cy}`)) { g.moveTo(x + 1, y); g.lineTo(x + 1, y + 1); }
      }
      g.lineWidth = 1.5 * px;
      g.strokeStyle = 'rgba(0,0,0,0.85)';
      g.stroke();
      g.strokeStyle = '#ffffff';
      g.setLineDash([5 * px, 4 * px]);
      g.lineDashOffset = -((antsAt / 60) % 9) * px;
      g.stroke();
      g.setLineDash([]);
      g.lineDashOffset = 0;
    } else if (sel) {
      g.fillStyle = 'rgba(63,167,255,0.10)';
      g.fillRect(sel.x, sel.y, sel.w, sel.h);
      ants(sel, '#ffffff');
      /* one picked element: what it's tied to (its exit, its buttons or gates) */
      if (tool === 'pointer' && sel.w === 1 && sel.h === 1) {
        g.strokeStyle = 'rgba(255,226,122,0.95)';
        g.lineWidth = Math.max(0.06, 2 * px);
        for (const q of relatedCells(d, [sel.x, sel.y])) if (!(q as MapCell)[2]) g.strokeRect(q[0] + 0.08, q[1] + 0.08, 0.84, 0.84);
      }
    }
    /* the off-grid things the selection holds (whatever touches a picked cell): a box round each */
    if (sel && !f && tool === 'pointer') {
      const held = heldNow(d, sel);
      if (held) {
        const boxes = heldBoxes(d, held);
        g.lineWidth = Math.max(0.05, 1.5 * px);
        g.setLineDash([]);
        g.strokeStyle = 'rgba(0,0,0,0.8)';
        for (const b of boxes) g.strokeRect(b.x0 - 0.06, b.y0 - 0.06, b.x1 - b.x0 + 0.12, b.y1 - b.y0 + 0.12);
        g.strokeStyle = '#7cd8ff';
        g.setLineDash([4 * px, 3 * px]);
        for (const b of boxes) g.strokeRect(b.x0 - 0.06, b.y0 - 0.06, b.x1 - b.x0 + 0.12, b.y1 - b.y0 + 0.12);
        g.setLineDash([]);
      }
    }
    /* the 3D view's turn ring: round what's picked, its knob at its facing, the angle while hovered or dragged */
    if (e3) {
      const ab = action.current, rs = ab?.k === 'ring' ? ab.set : ringSetNow();
      const ring = ab?.k === 'ring' ? ab.ring : rs && ringOf(d, rs);
      if (rs && ring) {
        const hot = ringHover.current || ab?.k === 'ring';
        const lw = Math.max(0.06, (hot ? 4 : 3) * px);
        g.save();
        g.lineWidth = lw * 2.2;
        g.strokeStyle = 'rgba(6,10,22,0.75)';
        g.beginPath();
        g.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
        g.stroke();
        g.lineWidth = lw;
        g.strokeStyle = hot ? '#9fd0ff' : '#5fb0ff';
        g.stroke();
        /* while dragging: the turn so far, as a filled wedge from where it started */
        if (ab?.k === 'ring' && ab.deg) {
          const a0 = Math.atan2(ab.from[1] - ring.y, ab.from[0] - ring.x);
          g.fillStyle = 'rgba(95,176,255,0.18)';
          g.beginPath();
          g.moveTo(ring.x, ring.y);
          g.arc(ring.x, ring.y, ring.r, a0, a0 + (ab.deg * Math.PI) / 180, ab.deg < 0);
          g.closePath();
          g.fill();
        }
        /* the knob: at the single thing's facing, else at the top */
        const face = shownAngle(d, rs);
        const ka = face === null ? -Math.PI / 2 : (face * Math.PI) / 180;
        const kx = ring.x + Math.cos(ka) * ring.r, ky = ring.y + Math.sin(ka) * ring.r;
        g.fillStyle = '#ffffff';
        g.strokeStyle = 'rgba(6,10,22,0.85)';
        g.lineWidth = Math.max(0.04, 1.5 * px);
        g.beginPath();
        g.arc(kx, ky, Math.max(0.18, 7 * px), 0, Math.PI * 2);
        g.fill();
        g.stroke();
        if (hot) {
          const label = ab?.k === 'ring' ? `Turn ${ab.deg}°${face !== null ? ` · facing ${face}°` : ''}` : `Turn round the up axis${face !== null ? ` · ${face}°` : ''}`;
          g.font = `700 ${Math.max(0.32, 13 * px)}px system-ui, sans-serif`;
          g.textAlign = 'center';
          g.textBaseline = 'bottom';
          const ty = ring.y - ring.r - Math.max(0.2, 8 * px);
          g.lineWidth = Math.max(0.06, 3 * px);
          g.strokeStyle = 'rgba(6,10,22,0.9)';
          g.strokeText(label, ring.x, ty);
          g.fillStyle = '#e8f3ff';
          g.fillText(label, ring.x, ty);
        }
        g.restore();
      }
    }
    if (linkFrom && !(linkFrom as MapCell)[2]) {
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(0.08, 2 * px);
      g.strokeRect(linkFrom[0] + 0.05, linkFrom[1] + 0.05, 0.9, 0.9);
    }
    const hv = hoverRef.current;
    /* the Pointer's label of what's under the mouse (a DOM layer, placed here so it follows zoom and pan) */
    const tip = hoverTipRef.current;
    if (tip) {
      const label = hv && editable && !f && (tool === 'pointer' || ptrDelegate.current) && !action.current ? hoverName.current : '';
      /* (3D: beside the tile as the camera sees it) */
      const sp = label && hv ? (e3 ? ed3.current!.screenOf(hv[0] + 1, hv[1] + 0.5) : { x: ox + (hv[0] + 1) * s, y: oy + hv[1] * s + s / 2 }) : null;
      /* (written only when they change: this runs every frame, and each write makes the page lay out and paint again) */
      if (label && hv && sp) {
        if (tip.textContent !== label) tip.textContent = label;
        if (tip.hidden) tip.hidden = false;
        const left = Math.min((e3 ? el.clientWidth : W) - tip.offsetWidth - 6, sp.x + 8);
        /* (moved with a transform: following the mouse is not a layout shift) */
        const X = `translate(${Math.max(6, left)}px, ${Math.max(6, sp.y - tip.offsetHeight / 2)}px)`;
        if (tip.style.transform !== X) tip.style.transform = X;
      } else if (!tip.hidden) tip.hidden = true;
    }
    /* Rows and columns on: a strip along the top and left edges with a tick between every line; the + or − under the
       pointer, the line it would insert (a blue line) or delete (the line tinted red) */
    if (rowsModeRef.current && editable && !e3) {
      const G = GUTTER * px;
      g.fillStyle = 'rgba(124,180,255,0.10)';
      g.fillRect(0, -G, m.w, G);
      g.fillRect(-G, 0, G, m.h);
      g.strokeStyle = 'rgba(160,195,255,0.45)';
      g.lineWidth = Math.max(0.03, px);
      g.beginPath();
      const step = Math.max(1, Math.ceil(6 * px));
      for (let x = 0; x <= m.w; x += step) { g.moveTo(x, -G * 0.45); g.lineTo(x, 0); }
      for (let y = 0; y <= m.h; y += step) { g.moveTo(-G * 0.45, y); g.lineTo(0, y); }
      g.stroke();
      const gh = gutterHover.current;
      if (gh) {
        const r = 7 * px, col = gh.axis === 'col';
        const cx = col ? (gh.kind === 'before' ? gh.i : gh.i + 0.5) : -G / 2, cy = col ? -G / 2 : gh.kind === 'before' ? gh.i : gh.i + 0.5;
        if (gh.kind === 'before') {
          g.strokeStyle = '#5fb0ff';
          g.lineWidth = Math.max(0.06, 2 * px);
          g.beginPath();
          if (col) { g.moveTo(gh.i, 0); g.lineTo(gh.i, m.h); } else { g.moveTo(0, gh.i); g.lineTo(m.w, gh.i); }
          g.stroke();
        } else {
          g.fillStyle = 'rgba(255,90,110,0.28)';
          if (col) g.fillRect(gh.i, 0, 1, m.h); else g.fillRect(0, gh.i, m.w, 1);
        }
        g.fillStyle = gh.kind === 'before' ? '#2f7fe0' : '#d9435c';
        g.beginPath();
        g.arc(cx, cy, r, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#fff';
        g.lineWidth = Math.max(0.05, 1.8 * px);
        g.beginPath();
        g.moveTo(cx - r * 0.5, cy); g.lineTo(cx + r * 0.5, cy);
        if (gh.kind === 'before') { g.moveTo(cx, cy - r * 0.5); g.lineTo(cx, cy + r * 0.5); }
        g.stroke();
      }
    }
    /* a map edge being dragged (or a resize waiting on its question): the new size, dashed, its W × H, and in red
       what it would cut off */
    const rz = action.current?.k === 'resize' ? action.current : resizeAsk.current;
    const eh = edgeHover.current;
    if (eh && !rz && !action.current && !e3) {
      g.strokeStyle = 'rgba(124,227,139,0.9)';
      g.lineWidth = Math.max(0.08, 3 * px);
      g.beginPath();
      if (eh.l) { g.moveTo(0, 0); g.lineTo(0, m.h); }
      if (eh.r) { g.moveTo(m.w, 0); g.lineTo(m.w, m.h); }
      if (eh.t) { g.moveTo(0, 0); g.lineTo(m.w, 0); }
      if (eh.b) { g.moveTo(0, m.h); g.lineTo(m.w, m.h); }
      g.stroke();
    }
    if (rz && !e3) {
      const { r } = rz, x0 = -r.left, y0 = -r.top, nw = m.w + r.left + r.right, nh = m.h + r.top + r.bottom;
      g.fillStyle = 'rgba(255,90,110,0.45)';
      for (const c of rz.cut) g.fillRect(c[0], c[1], 1, 1);
      g.strokeStyle = '#7ce38b';
      g.lineWidth = Math.max(0.06, 2 * px);
      g.setLineDash([6 * px, 4 * px]);
      g.strokeRect(x0, y0, nw, nh);
      g.setLineDash([]);
      /* (the label by the edge or corner being dragged, outside the map, clear of the toasts at the bottom) */
      const label = `${nw} × ${nh}`, ed: Edges = (rz as { ed?: Edges }).ed ?? { l: false, r: true, t: false, b: false };
      g.font = `700 ${13 * px}px Inter Variable, system-ui, sans-serif`;
      const tw = g.measureText(label).width, gap = 10 * px, bw = tw + 12 * px, bh = 20 * px;
      /* (kept on the visible part of the canvas) */
      const fitIn = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
      const lx = fitIn(ed.r ? x0 + nw + gap : ed.l ? x0 - gap - bw : x0 + nw / 2 - bw / 2, -ox / s + 4 * px, (W - ox) / s - bw - 4 * px) + 6 * px;
      const ly = fitIn(ed.b ? y0 + nh + gap : ed.t ? y0 - gap - bh : y0 + nh / 2 - bh / 2, -oy / s + 4 * px, (H - oy) / s - bh - 4 * px);
      g.fillStyle = 'rgba(6,9,18,0.85)';
      g.fillRect(lx - 6 * px, ly, bw, bh);
      g.fillStyle = '#a8f0b2';
      g.textBaseline = 'top';
      g.fillText(label, lx, ly + 4 * px);
    }
    /* (the Draw wall tool marks the pointer its own way) */
    /* the Eraser's footprint (and its mirror with symmetry on) */
    if (hv && editable && !f && tool === 'erase') {
      const er = eraserRef.current, ab = action.current;
      const cells = ab?.k === 'erasebox' ? formCells(ab.form, ab.start, ab.end) : brushCells(hv, er.size, er.shape, m.w, m.h);
      const sm = symmetry(sym, m.w, m.h);
      /* floors too (its switch, Alt held or an Alt stroke): a filled square; else a faint one with its outline */
      const all = eraseFloorsRef.current || altHeld.current || ((ab?.k === 'erase' || ab?.k === 'erasebox') && !!ab.all);
      g.fillStyle = all ? 'rgba(255,90,110,0.6)' : 'rgba(255,90,110,0.12)';
      g.strokeStyle = all ? 'rgba(255,200,210,0.95)' : 'rgba(255,120,140,0.9)';
      g.lineWidth = Math.max(0.05, 1.5 * px);
      for (const c of cells) {
        g.fillRect(c[0], c[1], 1, 1);
        const mm = sm.pt(c);
        if (mm && !same(mm, c)) g.fillRect(mm[0], mm[1], 1, 1);
      }
      const b = selOf(cells);
      if (b) g.strokeRect(b.x, b.y, b.w, b.h);
    } else if (hv && editable && !f && tool !== 'draw') {
      g.strokeStyle = tool === 'pick' ? 'rgba(124,227,139,0.95)' : tool === 'pointer' && picking ? 'rgba(255,226,122,0.95)' : 'rgba(255,255,255,0.75)';
      g.lineWidth = Math.max(0.05, 1.5 * px);
      /* (Draw with a bigger brush: its square) */
      const bn = paintAs(tool) === 'paint' && !action.current ? brushN() : 1;
      const fp = bn > 1 ? selOf(brushCells(hv, bn, 'square', m.w, m.h)) : null;
      if (fp) g.strokeRect(fp.x, fp.y, fp.w, fp.h);
      else g.strokeRect(hv[0], hv[1], 1, 1);
      const mm = sym === 'mirror' ? [m.w - 1 - hv[0], hv[1]] : sym === 'rotate' ? [m.w - 1 - hv[0], m.h - 1 - hv[1]] : null;
      if (mm && isPaintTool(tool)) {
        g.strokeStyle = 'rgba(255,255,255,0.3)';
        g.strokeRect(mm[0], mm[1], 1, 1);
      }
    }
    /* the people editing with you: a pointer and their name where their mouse is (2D only) */
    if (!e3 && peersRef.current.length) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.font = '600 12px Inter Variable, system-ui, sans-serif';
      /* their selection boxes, dashed in their color */
      for (const p of peersRef.current) {
        if (!p.sel) continue;
        const [bx, by, bw, bh] = p.sel;
        g.strokeStyle = p.color;
        g.lineWidth = 2;
        g.setLineDash([6, 4]);
        g.strokeRect(ox + bx * s + 1, oy + by * s + 1, bw * s - 2, bh * s - 2);
        g.setLineDash([]);
      }
      for (const p of peersRef.current) {
        if (p.x === undefined || p.y === undefined) continue;
        const sx = ox + p.x * s, sy = oy + p.y * s;
        if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
        g.fillStyle = p.color;
        g.strokeStyle = 'rgba(0,0,0,0.55)';
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(sx, sy);
        g.lineTo(sx + 3.5, sy + 13);
        g.lineTo(sx + 6.5, sy + 8.5);
        g.lineTo(sx + 12, sy + 8);
        g.closePath();
        g.stroke();
        g.fill();
        const tw = g.measureText(p.name).width;
        g.fillStyle = p.color;
        g.beginPath();
        g.roundRect(sx + 10, sy + 12, tw + 12, 18, 9);
        g.fill();
        g.fillStyle = '#10131c';
        g.fillText(p.name, sx + 16, sy + 25);
      }
    }
    if ((sel || f) && !fl && antsLive) requestDrawSoon();
    /* (a multi-layer map: the layer you edit) */
    drawMini(layerArtRef.current?.active ?? m, W, H, !e3 && (vx0 > 0 || vy0 > 0 || vx1 < m.w || vy1 < m.h));
    /* 3D: the overlays are in; the 3D frame now */
    if (e3) ed3.current!.overlayDone();
  };
  /* marching ants move a few times a second, not every frame, and only for a while after your last input */
  const antsTimer = useRef(0);
  const lastInput = useRef(performance.now());
  const antsClock = useRef(0);
  useEffect(() => {
    const woke = () => {
      const was = performance.now() - lastInput.current >= ANTS_REST_MS;
      lastInput.current = performance.now();
      /* (resting: march again) */
      if (was) requestDraw();
    };
    const o = { passive: true, capture: true };
    for (const k of ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(k, woke, o);
    return () => { for (const k of ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const) window.removeEventListener(k, woke, o); };
  }, [requestDraw]);
  const requestDrawSoon = () => {
    if (!antsTimer.current) antsTimer.current = window.setTimeout(() => {
      antsTimer.current = 0;
      requestDraw();
    }, 120);
  };
  const drawMini = (m: ParsedMap, W: number, H: number, show: boolean) => {
    const c = miniRef.current;
    if (!c) return;
    c.style.display = show ? 'block' : 'none';
    if (!show) return;
    const max = 168;
    const ms = Math.min(max / m.w, max / m.h, 6);
    const cw = Math.max(1, Math.round(m.w * ms)), ch = Math.max(1, Math.round(m.h * ms));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let mc = mini.current;
    /* (per section on a big map, as the map picture: settleLater) */
    const sectioned = m.w * m.h > SETTLE_CELLS && !layerArtRef.current;
    if (mc && mc.parsed !== m && (action.current || sectioned)) {
      /* (painting: the minimap too, changed cells only until the stroke ends) */
      const box = changedBox(mc.parsed.def, m.def);
      if (box === 'same') mc.parsed = m;
      else if (box && mc.c.width === m.w * mc.P && mc.c.height === m.h * mc.P) {
        patchPicture(mc.c, { x0: 0, y0: 0, x1: m.w, y1: m.h }, mc.P, m, box, false);
        mc.parsed = m;
        mc.patched = true;
        if (sectioned) settleLater();
      }
    }
    if (!mc || mc.parsed !== m || (mc.patched && !action.current && !sectioned)) {
      const img = mc?.c ?? document.createElement('canvas');
      const P = Math.max(1, Math.floor(ms * dpr));
      img.width = m.w * P;
      img.height = m.h * P;
      drawStatic(img.getContext('2d')!, m, P);
      mc = mini.current = { parsed: m, c: img, s: ms, P };
    }
    if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) {
      c.width = Math.round(cw * dpr);
      c.height = Math.round(ch * dpr);
      c.style.width = `${cw}px`;
      c.style.height = `${ch}px`;
    }
    const g = c.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(mc.c, 0, 0, c.width, c.height);
    const v = view.current;
    const k = c.width / m.w / v.s; /* the same tiles-to-pixels scale the pointer math uses */
    g.strokeStyle = '#ffd23f';
    g.lineWidth = 1.5 * dpr;
    g.strokeRect(-v.x * k, -v.y * k, W * k, H * k);
  };
  drawRef.current = draw;
  /* bot playtest: "Test with bots" opens the Check tab; the overlay changing re-renders, which redraws */
  useBotPlaytestRequest(() => openTab('check'));
  useBotPlaytestOverlay();
  useEffect(() => requestDraw());

  /* Minimap: grabbing the view box drags it from where it was grabbed; pressing elsewhere centers the view there
     and then drags. Works in tiles (from the minimap's on-screen size), so CSS scaling and devicePixelRatio don't matter. */
  const onMini = (e: React.PointerEvent) => {
    const c = miniRef.current!, m = parsedRef.current, el = wrapRef.current;
    if (!m || !el) return;
    const a0 = action.current;
    if (e.type === 'pointerup' || e.type === 'pointercancel' || e.type === 'lostpointercapture') {
      if (a0?.k === 'mini') action.current = null;
      return;
    }
    if (e.type !== 'pointerdown' && a0?.k !== 'mini') return;
    const r = c.getBoundingClientRect();
    const tx = ((e.clientX - r.left) / r.width) * m.w, ty = ((e.clientY - r.top) / r.height) * m.h;
    const { s, x, y } = view.current;
    const vw = el.clientWidth / s, vh = el.clientHeight / s;
    const vx = -x / s, vy = -y / s;
    if (e.type === 'pointerdown') {
      if (e.button !== 0) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      const inBox = tx >= vx && tx <= vx + vw && ty >= vy && ty <= vy + vh;
      action.current = inBox ? { k: 'mini', ox: tx - vx, oy: ty - vy, x0: vx, y0: vy } : { k: 'mini', ox: vw / 2, oy: vh / 2, x0: vx, y0: vy };
      if (inBox) return;
    }
    const a = action.current as Extract<Action, { k: 'mini' }>;
    /* keep the box on the map; a view that started past an edge may stay there but not go further out */
    const clamp = (v: number, size: number, span: number, start: number) =>
      span >= size ? start : Math.min(Math.max(v, Math.min(0, start)), Math.max(size - span, start));
    const nx = clamp(tx - a.ox, m.w, vw, a.x0), ny = clamp(ty - a.oy, m.h, vh, a.y0);
    /* after a click near an edge, drag from where the box landed, so there's no dead zone */
    if (e.type === 'pointerdown') action.current = { ...a, ox: tx - nx, oy: ty - ny };
    setView(s, -nx * s, -ny * s);
  };

  /* ---------- map-wide actions ---------- */
  /* Round corners… on picked wall tiles: they become one rounded CAD shape per material (shapeOps.ts tilesToCad) */
  const [roundAsk, setRoundAsk] = useState<{ r: number; smooth: boolean } | null>(null);
  const roundPicked = () => {
    const r = selRef.current, ask = roundAsk;
    if (!r || !ask) return;
    const out = tilesToCad(defRef.current, selCells(r), ask.r, ask.smooth);
    if (typeof out === 'string') return setMsg({ text: out, err: true });
    commit(out.def);
    setRoundAsk(null);
    setSel(null);
    setMsg({ text: `Rounded: ${out.made} ${out.made === 1 ? 'shape' : 'shapes'} with ${ask.r} tile corners. Change the radius with Draw wall (D).` });
  };
  const roundCorners = () => {
    commit({ ...def, tiles: smoothTiles(def.tiles) });
    setMsg({ text: 'Corners rounded. Ctrl+Z to undo.' });
  };
  /* Rebuilds the right half from the left half, swapping team tiles. */
  const mirrorLeft = () => {
    const rotate = sym === 'rotate';
    const halfW = Math.ceil(w / 2);
    const overlap = w % 2 === 1;
    const half = def.tiles.map((r) => r.padEnd(w, '#').slice(0, halfW));
    const { tiles, map } = mirrorHalf(half, { rotate, overlap });
    const inLeft = (p: P) => p[0] < halfW - (overlap ? 1 : 0) || (overlap && p[0] === halfW - 1);
    const links = (def.links ?? []).filter((l) => inLeft(l.button)).flatMap((l) => {
      const t = l.targets.filter(inLeft);
      return [{ button: l.button, targets: t }, { button: map(l.button), targets: t.map(map) }];
    });
    const portals = (def.portals ?? []).filter(([a, b]) => inLeft(a) && inLeft(b)).flatMap(([a, b]) => [[a, b], [map(a), map(b)]] as [P, P][]);
    const oneWay = (def.oneWay ?? []).filter(([a, b]) => inLeft(a) && inLeft(b)).flatMap(([a, b]) => [[a, b], [map(a), map(b)]] as [P, P][]);
    for (const [k, v] of Object.entries(def.portalRoute ?? {})) {
      const p = k.split(',').map(Number) as P, q = map(p);
      if (v !== 'team' || !inLeft(p) || (q[0] === p[0] && q[1] === p[1])) continue;
      const same = (a: readonly number[], b: readonly number[]) => a[0] === b[0] && a[1] === b[1] && (a[2] ?? 0) === (b[2] ?? 0);
      const at = oneWay.flatMap(([a, b], i) => (a[0] === q[0] && a[1] === q[1] && !same(a, b) ? [i] : []));
      const d0 = at.length ? oneWay[at[0]][1] : undefined;
      const d1 = d0 && at.map((i) => oneWay[i][1]).find((b) => !same(b, d0));
      if (!d0 || !d1) continue;
      for (const i of at) {
        const b = oneWay[i][1];
        if (same(b, d0)) oneWay[i] = [oneWay[i][0], d1];
        else if (same(b, d1)) oneWay[i] = [oneWay[i][0], d0];
      }
    }
    const spawnZones = def.spawnZones?.filter((z) => inLeft([z.x, z.y])).flatMap((z) => {
      const [x, y] = map([z.x, z.y]);
      return [z, { ...z, x, y, team: (z.team === 1 ? 2 : 1) as 1 | 2 }];
    });
    const portalRest = def.portalRest && Object.fromEntries(Object.entries(def.portalRest).flatMap(([k, v]) => {
      const p = k.split(',').map(Number) as P;
      if (!inLeft(p)) return [];
      const q = map(p);
      return [[k, v], [`${q[0]},${q[1]}`, v]];
    }));
    /* (and how each portal picks its exit) */
    const portalRoute = def.portalRoute && Object.fromEntries(Object.entries(def.portalRoute).flatMap(([k, v]) => {
      const p = k.split(',').map(Number) as P;
      if (!inLeft(p)) return [];
      const q = map(p);
      return [[k, v], [`${q[0]},${q[1]}`, v]];
    }));
    /* the hazards' settings (MapDef.traps) mirror too, lasers and crushers facing the mirrored way */
    const traps = def.traps && Object.fromEntries(Object.entries(def.traps).flatMap(([k, v]) => {
      const p = k.split(',').map(Number) as P;
      if (!inLeft(p)) return [];
      const q = map(p);
      const ch = def.tiles[p[1]]?.[p[0]];
      if (!ch || TRAP_AIM[ch] === undefined) return [[k, v], [`${q[0]},${q[1]}`, v]];
      const d = turnDir(v.dir ?? TRAP_AIM[ch], rotate ? 'r180' : 'fx');
      const mv: typeof v = { ...v, dir: d };
      if (d === TRAP_AIM[ch]) delete mv.dir;
      return [[k, v], [`${q[0]},${q[1]}`, mv]];
    }));
    commit({ ...def, tiles, links, portals, oneWay, spawnZones, portalRest, ...(def.portalRoute ? { portalRoute } : {}), ...(def.traps ? { traps: traps && Object.keys(traps).length ? traps : undefined } : {}) });
    setMsg({ text: `Right half rebuilt from the left (${rotate ? 'turned' : 'mirrored'}).` });
  };
  const grow = (side: 'top' | 'right' | 'bottom' | 'left', n: number) => void applyResize({ top: 0, right: 0, bottom: 0, left: 0, [side]: n });
  const setSize = (nw: number, nh: number) => {
    if (!Number.isFinite(nw) || !Number.isFinite(nh) || (nw === w && nh === h)) return;
    void applyResize({ top: 0, left: 0, right: Math.round(nw) - w, bottom: Math.round(nh) - h });
  };

  const stats = useMemo(() => {
    if (!parsed) return null;
    const count = (t: string) => parsed.features.filter((f) => f.type === t).length;
    let floor = 0;
    for (const row of parsed.grid) for (const c of row) if (c !== '#' && c !== ' ') floor++;
    return { floor, flags: count('flag'), boosts: count('boost'), spikes: count('spike'), powerups: count('powerup'), bombs: count('bomb'), portals: count('portal'), gates: count('gate'), spawns: count('spawn') };
  }, [parsed]);

  /* a problem's tile word clicked: that tile, ready to place, shown in the palette */
  const pickTile = (ch: string) => {
    if (!editable) return;
    cancelFloat();
    setTile(ch);
    if (NO_BRUSH.has(tool)) setTool(painterRef.current.kind);
    edSfx.select?.(false);
    setMsg({ text: `${LEGEND[ch]?.name ?? 'Tile'} picked` });
    requestAnimationFrame(() => document.querySelector(`[data-tut="tile-${CSS.escape(ch)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  };
  const showProblem = (p: Problem) => {
    openTab('check');
    if (!p.cells.length) return;
    /* about another layer only: go to it first */
    let cells = p.cells;
    if (cells.every((c) => (c as MapCell)[2])) {
      const from = layerRef.current, go = swapIdx((cells[0] as MapCell)[2]!, from);
      switchLayer(go);
      cells = cells.map((c) => reView(c as MapCell, from, go) as P);
    }
    cells = cells.filter((c) => !(c as MapCell)[2]);
    if (!cells.length) return;
    centerOn(cells[0]);
    setFlash({ cells, until: performance.now() + 2600 });
  };

  const testMap = async () => {
    /* editing together: everyone goes to the test game */
    if (collab.current && editable) return testTogether();
    const errs = validateMap(canon);
    if (errs.length) {
      openTab('check');
      return setMsg({ text: errs[0], err: true });
    }
    setBusy(true);
    try {
      await flush();
      const room = await createPrivateGame({ map: canon });
      markTutorial('test');
      markQuickStart('test');
      navigate(`/g/${room}`);
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
      setBusy(false);
    }
  };
  /* Play here: blocking problems (the Check tab's red ones) say so instead, like Test with bots */
  /* `from`: 'pointer' starts at the tile under the pointer when it's open floor (else where you last started);
     'spawn' starts at your team's spawn (or flag, or the middle) */
  /* Play here, step one: click where your ball starts (E again uses your last spot, Esc cancels) */
  const askStart = () => {
    if (isTouch()) return setMsg({ text: 'Playing needs a keyboard.', err: true });
    setMenu(null);
    setPickStart(true);
    setMsg({ text: playStartRef.current.cell ? 'Click where your ball starts, or press E for your last spot.' : 'Click where your ball starts, or press E for the spawn.' });
  };
  /* the tile menu's Play from here: that tile, on this layer */
  const playFrom = (p: P) => {
    if (isTouch()) return setMsg({ text: 'Playing needs a keyboard.', err: true });
    setPickStart(false);
    setPlayStart((st) => ({ ...st, cell: mapCell(p[0], p[1], layerRef.current) }));
    setMenu(null);
    setPlaying(true);
  };
  const playHere = (from: 'pointer' | 'spawn' | 'last' = 'pointer') => {
    if (isTouch()) return setMsg({ text: 'Playing needs a keyboard.', err: true });
    try {
      parseMap(def);
    } catch (e) {
      return setMsg({ text: (e as Error).message || 'The map could not be read.', err: true });
    }
    const h = hoverRef.current;
    const ch = h ? def.tiles[h[1]]?.[h[0]] : undefined;
    const open = !!ch && !isSolidChar(ch);
    if (from === 'spawn') setPlayStart((s) => ({ ...s, cell: null }));
    else if (from === 'pointer' && open && h) setPlayStart((s) => ({ ...s, cell: mapCell(h[0], h[1], layerRef.current) }));
    setMenu(null);
    setPlaying(true);
  };
  /* Publish and Update open a dialog first: who can see it (a new map starts public, an update keeps its level) */
  const askPublish = () => {
    if (!isOnline()) return setMsg({ text: 'Needs a connection.' });
    if (!me) return setMsg({ text: 'Sign in to publish maps.', err: true });
    const errs = errorsNow();
    if (errs.length) {
      openTab('check');
      return setMsg({ text: `Fix ${errs.length === 1 ? 'one problem' : `${errs.length} problems`} before publishing.`, err: true });
    }
    /* one title per map per author (shared/mapTitles.ts): caught here before the server says it */
    if (PAGING_LIVE && titleClash(def.name || 'Untitled', (mine?.maps ?? []).filter((m) => !(ownPublished && m.id === def.id)).map((m) => m.name))) {
      const was = ownPublished ? mine?.maps.find((m) => m.id === def.id)?.name : undefined;
      if (!was || titleKey(was) !== titleKey(def.name || 'Untitled')) return setMsg({ text: dupeTitleMsg(def.name || 'Untitled'), err: true });
    }
    setPubVis((ownPublished && mine?.maps.find((m) => m.id === def.id)?.visibility) || 'public');
    setPubCredit(def.source?.from === 'Credit' ? { on: true, name: def.source.author, url: def.source.url ?? '' } : { on: false, name: '', url: '' });
    setModal('publish');
  };
  /* clears (server/mapClears.ts, MAP_PIN_ON): Publish needs this exact map cleared in a game on the server by you or a
     co-editor; the dialog asks the server and says so */
  /* (clear it first, server/clearFirst.ts: `gate` the server would refuse it as public now, `run` it can be cleared
     alone in a clear run; an older server sends neither) */
  /* (`gates`: refused at each visibility, the same rule as the server's publish: a course or Race map public only, a
     capture map at every one) */
  const [clearSt, setClearSt] = useState<{ need: ClearKind | null; cleared: MapClear | null; gate?: boolean; gates?: Partial<Record<MapVisibility, boolean>>; run?: boolean } | 'loading' | null>(null);
  useEffect(() => {
    if (!MAP_PIN_ON || modal !== 'publish' || !me) return setClearSt(null);
    let live = true;
    setClearSt('loading');
    api<{ need: ClearKind | null; cleared: MapClear | null }>('/maps/clear-check', { method: 'POST', body: { map: ownPublished ? canon : { ...canon, id: 'new' }, draft: draftIdRef.current ?? undefined } })
      .then((r) => live && setClearSt(r), () => live && setClearSt(null));
    return () => {
      live = false;
    };
  }, [modal]); // eslint-disable-line react-hooks/exhaustive-deps
  const needsClear = MAP_PIN_ON && (clearSt === 'loading' || (!!clearSt && clearSt.gate === undefined && !!clearSt.need && !clearSt.cleared));
  /* a map the rule refuses at the picked visibility: Publish says Clear it first, which starts the clear run for a course
     (pages/CoursePlay.tsx /course/clear) or a test game on a server for a Race or capture map. Back from a clear, the
     dialog opens again */
  const clearFirst = MAP_PIN_ON && !!clearSt && clearSt !== 'loading' && !clearSt.cleared && (clearSt.gates ? !!clearSt.gates[pubVis] : !!clearSt.gate && pubVis === 'public');
  const startClear = async () => {
    if (!clearSt || clearSt === 'loading' || !clearSt.run) {
      setModal(null);
      return void testMap();
    }
    setBusy(true);
    try {
      await flush();
      handClear({ def: ownPublished ? canon : { ...canon, id: 'new' }, back: location.pathname + location.search });
      navigate('/course/clear');
    } finally {
      setBusy(false);
    }
  };
  const [clearReturn, setClearReturn] = useState(() => clearedBack());
  useEffect(() => {
    if (!clearReturn || !me) return;
    const tm = setTimeout(() => {
      setClearReturn(false);
      askPublish();
    }, 600);
    return () => clearTimeout(tm);
  }, [clearReturn, me, def.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const publish = async () => {
    if (!isOnline()) return setMsg({ text: 'Needs a connection.' });
    if (!me) return setMsg({ text: 'Sign in to publish maps.', err: true });
    const errs = errorsNow();
    if (errs.length) {
      openTab('check');
      return setMsg({ text: `Fix ${errs.length === 1 ? 'one problem' : `${errs.length} problems`} before publishing.`, err: true });
    }
    /* an import keeps its source; otherwise the publish box's credit (or none) */
    const imported = !!def.source && !isRemix(def) && def.source.from !== 'Credit';
    const credName = pubCredit.name.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!imported && pubCredit.on && !credName) return setMsg({ text: 'Name the original author, or turn off the credit.', err: true });
    if (!imported && pubCredit.on && pubCredit.url.trim() && !/^https:\/\/\S+$/.test(pubCredit.url.trim())) return setMsg({ text: 'The link must start with https://', err: true });
    const source: MapDef['source'] = imported || isRemix(def) ? def.source : pubCredit.on ? { from: 'Credit', author: credName, url: pubCredit.url.trim() || undefined } : undefined;
    if (imported && def.source && def.source.author.toLowerCase() !== me.name.toLowerCase() && !def.id.startsWith('u-')) {
      const ok = await confirmUi(`This map was made by ${def.source.author || 'someone else'}. Publish it only if you made it or have their permission. It will keep their name as the original author.`, { ok: 'Publish' });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const update = ownPublished;
      const sent = { ...canon, source };
      const r = await api<{ map: MapDef }>('/maps', { method: 'POST', body: { map: update ? sent : { ...sent, id: 'new' }, note: update ? saveNote : undefined, visibility: pubVis, draft: draftIdRef.current ?? undefined } });
      if (update) setSaveNote('');
      dirty.current = true;
      setDef({ ...def, id: r.map.id, author: r.map.author, name: r.map.name, source: r.map.source });
      await loadMine();
      void flush();
      markTutorial('publish');
      edSfx.saved();
      const page = { to: `/map/${encodeURIComponent(r.map.id)}`, label: 'Open its page' };
      setVerKey((k) => k + 1);
      setMsg({ text: update ? 'Updated. Players get the new version in their next game.' : pubVis === 'private' ? 'Published as private. Only you can open it.' : 'Published.', link: page });
      setModal(update ? null : 'share');
    } catch (e) {
      /* (out of room for maps: the line, and what uses it, server/mapRoom.ts) */
      roomMsg(e);
    }
    setBusy(false);
  };
  const unpublish = async (id: string, name: string) => {
    if (!(await confirmUi(`Unpublish ${name}? It leaves the map list and its share link stops working. Your draft stays.`, { ok: 'Unpublish', danger: true }))) return;
    try {
      await api(`/maps/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (defRef.current.id === id) {
        dirty.current = true;
        setDef({ ...defRef.current, id: 'new' });
      }
      await loadMine();
      setMsg({ text: `${name} is unpublished.` });
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
  };
  /* File › Delete map…: what deleting the open map does, by who you are to it. Your own draft (and its published map,
     unless you untick it) goes to the Trash in My maps for 30 days (with published versions kept for good, MAP_PIN_ON,
     the published map is deleted as from its page instead, server/mapDelete.ts); a map shared with you is removed from your maps
     (you leave it); staff editing someone else's published map delete it for good (the server logs it); a map only
     on this device is cleared. Then a fresh map. */
  const [delUnpub, setDelUnpub] = useState(true);
  const delWhat = (): { kind: 'local' | 'own' | 'shared' | 'staff'; draft: string | null; pub: string | null } | null => {
    /* (in by a draft link only: nothing of yours to delete or leave) */
    if (viewing || linkInfo) return null;
    if (adminEdit && !ownPublished) return { kind: 'staff', draft: null, pub: adminEdit.builtin ? null : adminEdit.id };
    if (collabDoc && collabRole && collabRole !== 'owner') return { kind: 'shared', draft: collabDoc, pub: null };
    const draft = collabDoc ?? draftId;
    const pub = ownPublished ? def.id : (draft && mine?.drafts.find((d) => d.id === draft)?.published) || null;
    if (!me || (!draft && !pub)) return { kind: 'local', draft: null, pub: null };
    return { kind: 'own', draft, pub };
  };
  /* File › Clear map: one undo step brings it all back, and the cleared map isn't saved over the kept one (this device or
     your account) until your next edit or Save, so a mis-click and a closed tab lose nothing (holdSave) */
  const clearAll = async () => {
    const d = canonNow();
    if (isClear(d)) return setMsg({ text: 'This map is already empty.' });
    if (!(await confirmUi(`Clear everything on ${def.name || 'this map'}?`, { ok: 'Clear', danger: true }))) return;
    cancelFloat();
    setSel(null);
    commit(clearMap(defRef.current));
    holdSave.current = true;
    setMsg({ text: 'Cleared. Undo (Ctrl+Z) brings it all back. Not saved until your next edit.' });
  };
  const deleteMap = async () => {
    const w = delWhat();
    if (!w) return;
    const name = def.name || 'the map';
    setBusy(true);
    try {
      if (w.kind === 'staff' && w.pub) await api(`/maps/${encodeURIComponent(w.pub)}`, { method: 'DELETE' });
      else if (w.kind === 'shared' || w.kind === 'own') {
        const keys = [w.draft, w.kind === 'own' && delUnpub && !MAP_PIN_ON ? w.pub : null].filter((k): k is string => !!k);
        if (keys.length) await api('/files/trash', { method: 'POST', body: { keys } });
        if (w.kind === 'own' && MAP_PIN_ON && delUnpub && w.pub) await api(`/maps/${encodeURIComponent(w.pub)}/delete`, { method: 'POST' });
      }
      if (collab.current) stopCollab();
      dirty.current = false;
      undoStack.current = [];
      setDraftId(null);
      setAdminEdit(null);
      setModal(null);
      if (EDITOR_TABS_LIVE) {
        /* (its copy on this device goes too) */
        dropDoc(docKey.current);
        if (tabsRef.current.length <= 1) navigate('/editor', true);
        await closeTab(activeTidRef.current, true);
      } else {
        openDoc(emptyMap(36, 22), { draftId: null, dirty: false });
        navigate('/editor', true);
        setNewTab('template');
        setModal('new');
      }
      if (me) void loadMine();
      const pubGone = w.kind === 'own' && MAP_PIN_ON && delUnpub && !!w.pub;
      setMsg({ text: w.kind === 'shared' ? `Removed ${name} from your maps.` : w.kind === 'own' && !w.draft && pubGone ? `Deleted ${name}.` : w.kind === 'own' ? `Deleted ${name}. ${pubGone ? 'Its draft is' : 'It\'s'} in the Trash in My maps for 30 days.` : `Deleted ${name}.` });
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
    setBusy(false);
  };
  const deleteDraft = async (row: DraftRow) => {
    if (!(await confirmUi(`Delete the draft ${row.name}? This can't be undone.`, { ok: 'Delete', danger: true }))) return;
    try {
      await api(`/drafts/${row.id}`, { method: 'DELETE' });
      if (draftIdRef.current === row.id) {
        setDraftId(null);
        dirty.current = false;
        navigate('/editor', true);
      }
      await loadMine();
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
  };

  const shareUrl = (id: string) => `${location.origin}/map/${encodeURIComponent(id)}`;
  const shareId = viewing?.id ?? (def.id.startsWith('u-') ? def.id : null);
  const copyLink = async (id: string) => {
    try {
      await navigator.clipboard.writeText(shareUrl(id));
      setMsg({ text: 'Link copied.' });
    } catch {
      setModal('share');
    }
  };

  /* Save (and Ctrl/Cmd+S): the draft right away. Signed in: your account; signed out: this device. */
  const canSave = editable && !viewing && !adminEdit && !(collabDoc && collabRole !== 'owner');
  const saveManual = async () => {
    if (!canSave) return;
    holdSave.current = false;
    if (!me) {
      try {
        /* saved on this device, still not in an account: it moves there when they sign in */
        if (EDITOR_TABS_LIVE) {
          if (!writeDoc(docKey.current, canonNow(), { draftId: draftIdRef.current, synced: false, base: baseRef.current, okey: offlineKeyRef.current })) throw new Error('full');
        } else {
          localStorage.setItem(DRAFT_KEY, JSON.stringify(canonNow()));
          localStorage.setItem(META_KEY, JSON.stringify({ draftId: draftIdRef.current, synced: false }));
        }
      } catch {
        return setMsg({ text: 'Could not save on this device.', err: true });
      }
      setLocalSaved(Date.now());
      edSfx.saved();
      return;
    }
    dirty.current = true;
    await flush();
    if (!dirty.current) edSfx.saved();
  };
  /* Duplicate: a new draft, "Copy of <name>", opened in place of this one */
  const canDuplicate = !!me && !viewing && !adminEdit && !(collabDoc && collabRole !== 'owner');
  const duplicate = async () => {
    if (!me) return;
    if (!isOnline()) return setMsg({ text: 'Needs a connection.' });
    await flush();
    const cur = canonNow();
    const copy: MapDef = { ...cur, id: 'new', name: `Copy of ${cur.name}`.slice(0, 40), author: me.name };
    setBusy(true);
    try {
      const r = await api<{ draft: { id: string } }>('/drafts', { method: 'POST', body: { map: copy } });
      withNewTab(() => openDoc(copy, { draftId: r.draft.id }));
      setSave({ state: 'saved', at: Date.now() });
      void loadMine();
      setMsg({ text: `Opened ${copy.name}.` });
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
    setBusy(false);
  };
  const openMine = () => {
    void loadMine();
    setModal('mine');
  };

  /* The top bar keeps one row: buttons that don't fit go into More, least used first (.lv1 to .lv10, editor.css). */
  const topRef = useRef<HTMLElement>(null);
  /* The map's name reads as plain text; a click, File > Rename map or F2 edits it in place. Enter or clicking away
     saves it (one undo step), Esc puts it back. */
  const nameRef = useRef<HTMLInputElement>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const nameCancel = useRef(false);
  /* (after F2 or the menu the pointer may still sit on the map: the name only lets go once it moves away) */
  const nameHold = useRef<'armed' | { x: number; y: number } | null>(null);
  const startRename = () => {
    const el = nameRef.current;
    if (!el || !editable) return;
    nameHold.current = 'armed';
    el.focus();
    el.select();
  };
  const endRename = () => {
    const v = nameDraft, cancel = nameCancel.current;
    nameCancel.current = false;
    nameHold.current = null;
    setNameDraft(null);
    if (!cancel && v !== null && v.trim() && v !== def.name) commit({ ...def, name: v }, 'name');
    groupRef.current = null;
  };
  /* the open top-bar menu (File, Edit, ...; All is the phone's one menu) */
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => !(e.target as Element).closest?.('.tbe-menu-box') && setMenu(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setMenu(null));
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc, true);
    };
  }, [menu]);
  /* note: a quiet word on the right, like "Needs a connection" on an online-only item while offline */
  /* checked: a menuitemcheckbox, its tick in the icon's place */
  const item = (key: string, icon: React.ReactNode, label: string, run: () => void, o: { keys?: string; disabled?: boolean; testid?: string; tut?: string; note?: string; checked?: boolean; tip?: string } = {}) => (
    <button key={key} role={o.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={o.checked} data-close className="tbe-menu-item" data-testid={o.testid} data-tut={o.tut} data-tip={o.tip} disabled={o.disabled} onClick={run}>
      {o.checked === undefined ? icon : o.checked ? <I.ICheck size={15} /> : <span className="tbe-mi-blank" />}
      <span>{label}</span>
      {o.note && <small className="tbe-mi-note">{o.note}</small>}
      {o.keys && <kbd>{o.keys}</kbd>}
    </button>
  );
  const selectAll = () => {
    cancelFloat();
    if (tool !== 'pointer') setToolState('pointer');
    const sz = mapSize(defRef.current);
    setSel({ x: 0, y: 0, w: sz.w, h: sz.h });
  };
  const showVersions = () => {
    openTab('map');
    requestAnimationFrame(() => document.querySelector('[data-testid=map-versions]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const menuItems = (m: MenuName): React.ReactNode[] => {
    const out: (React.ReactNode | false | null | undefined)[] = [];
    if (m === 'File') {
      out.push(
        item('new', <IconPlus size={15} />, 'New map…', () => { setNewTab('template'); setModal('new'); }, { testid: 'file-new', tip: 'New map…: start a blank map, one of the templates (yours too) or an import, and set your default for the + in the tabs' }),
        editable && item('savetemplate', <span className="tbe-mi-blank" />, 'Save as template…', () => void saveAsTemplate(), { testid: 'save-template', tip: 'Save as template: keeps this map (everything on it and its settings) as a starting point of yours, private, for File › New map… and your default' }),
        item('mine', <I.IFolder size={15} />, 'My maps', openMine, { tip: 'My maps: open one of your drafts or published maps' }),
        editable && item('rename', <span className="tbe-mi-blank" />, 'Rename map…', () => requestAnimationFrame(startRename), { keys: 'F2', testid: 'rename-map', tip: 'Rename map: edit the name at the top, up to 40 letters' }),
        EDITOR_TABS_LIVE && item('window', <INewWin />, 'Open in new window', () => void openWindow(activeTidRef.current), { testid: 'open-window', tip: 'Open in new window: moves this map to a browser window of its own, so two maps can sit side by side' }),
        canDuplicate && item('dup', <IconCopy size={15} />, 'Duplicate', () => void duplicate(), { disabled: busy || !online, testid: 'duplicate', note: online ? undefined : 'Needs a connection', tip: 'Duplicate: makes a new draft, Copy of this map, and opens it. This one stays as it is.' }),
        item('import', <IconUpload size={15} />, 'Import', () => { setNewTab('import'); setModal('new'); }, { tip: 'Import: load a map from a Fortunate Maps link, its PNG and JSON files, or a TagBalls JSON file' }),
        canSave && item('save', <I.ISave size={15} />, 'Save', () => void saveManual(), { keys: 'Ctrl+S', disabled: save.state === 'saving', testid: 'save', tip: 'Save: saves the draft now, to your account when signed in, else on this device' }),
        (adminEdit || ownPublished) && !viewing && !collabCode && item('versions', <I.IClock size={15} />, 'Version history', showVersions, { tip: 'Version history: the published versions of this map, in the Map tab' }),
        histKey && item('dhistory', <I.IClock size={15} />, 'Draft history', () => setModal('history'), { testid: 'draft-history', tip: 'Draft history: earlier copies of this draft, saved as you work, to look at, restore or copy' }),
        pubRow && item('page', <IconGlobe size={15} />, 'Map page', () => navigate(`/map/${encodeURIComponent(pubRow.id)}`), { tip: 'Map page: the published map\'s public page' }),
        editable && <ExportMenu key="export" def={canon} />,
        delWhat() && <hr key="hdel" />,
        editable && !viewing && item('clear', <span className="tbe-mi-blank" />, 'Clear map…', () => void clearAll(), { testid: 'clear-map', tip: 'Clear map: empties this map (walls, floor, pieces, objects, links), keeping its name, size, mode and settings. Undo brings it all back; nothing is saved until your next edit' }),
        delWhat() && item('delete', <IconTrash size={15} />, delWhat()!.kind === 'shared' ? 'Leave this map…' : 'Delete map…', () => { setDelUnpub(true); setModal('delete'); }, { testid: 'delete-map', tip: delWhat()!.kind === 'shared' ? 'Leave this map: takes this shared map out of your maps. The owner keeps it.' : 'Delete map: deletes this map. A signed-in draft waits in the Trash in My maps for 30 days.' }),
      );
    } else if (m === 'Edit' && editable) {
      out.push(
        item('undo', <I.IUndo size={15} />, 'Undo', undo, { keys: 'Ctrl+Z', disabled: !undoStack.current.length && !floating, tip: 'Undo: takes back your last change' }),
        item('redo', <I.IRedo size={15} />, 'Redo', redo, { keys: 'Ctrl+Shift+Z', disabled: !redoStack.current.length, tip: 'Redo: puts back the change you just undid' }),
        <button key="history" role="menuitem" className="tbe-menu-item" data-tip="History: every change this session, newest first. Pick one to go back to that point." disabled={!undoStack.current.length && !redoStack.current.length} onClick={() => setMenu('History')}><I.IClock size={15} /><span>History</span></button>,
        <hr key="h1" />,
        item('cut', <span className="tbe-mi-blank" />, 'Cut', () => copy(true), { keys: 'Ctrl+X', disabled: !sel, tip: 'Cut: copies the picked area and clears it to floor' }),
        item('copy', <IconCopy size={15} />, 'Copy', () => copy(), { keys: 'Ctrl+C', disabled: !sel, tip: 'Copy: copies the picked area, to paste here or in another map' }),
        item('paste', <span className="tbe-mi-blank" />, 'Paste', () => startPaste(readClip() ?? clip), { keys: 'Ctrl+V', disabled: !(readClip() ?? clip), tip: 'Paste: the last copied area follows the pointer; click to place it. Pick a bigger area first to fill it with copies' }),
        item('dup', <span className="tbe-mi-blank" />, 'Duplicate', duplicateSel, { keys: 'Ctrl+D', disabled: !sel, testid: 'duplicate-sel', tip: 'Duplicate: places a copy of the picked area right beside it' }),
        item('hist', <span className="tbe-mi-blank" />, 'Earlier copies', () => openTab('stamps'), { disabled: clipHistory.length < 2, tip: 'Earlier copies: your last few copied areas, in the Stamps tab, to paste again' }),
        item('del', <IconTrash size={15} />, 'Delete', erase, { keys: 'Delete', disabled: !sel, tip: 'Delete: removes what the Select filter takes; when that is nothing, the floor. Delete again for the floor' }),
        item('clearsel', <span className="tbe-mi-blank" />, 'Clear to empty', clearArea, { keys: 'Shift+Delete', disabled: !sel, testid: 'clear-sel', tip: 'Clear to empty: removes everything in the area, floor and decoration too' }),
        item('fillsel', <span className="tbe-mi-blank" />, 'Fill floor', fillFloor, { disabled: !sel, testid: 'fill-sel', tip: 'Fill floor: empty space in the area becomes floor' }),
        item('all', <I.ISelectAll size={15} />, 'Select all', selectAll, { keys: 'Ctrl+A', tip: 'Select all: picks the whole map' }),
        item('like', <span className="tbe-mi-blank" />, 'Select all like this', () => { const at = sel ? selCells(sel)[0] : hoverRef.current; if (at) selectLike(at); else setMsg({ text: 'Pick a tile first.' }); }, { keys: 'Ctrl+Shift+A', disabled: !sel, tip: 'Select all like this: picks every tile of the same kind and material, e.g. every ice wall' }),
        item('outerwalls', <span className="tbe-mi-blank" />, 'Select outer walls', () => selectWalls('outer'), { testid: 'sel-outer', tip: 'Every wall touching the outside of the map: its border, corners included' }),
        item('innerwalls', <span className="tbe-mi-blank" />, 'Select inner walls', () => selectWalls('inner'), { testid: 'sel-inner', tip: 'Every wall that isn’t on the outside' }),
        item('allwalls', <span className="tbe-mi-blank" />, 'Select all walls', () => selectWalls('all'), { testid: 'sel-walls', tip: 'Every wall cell on this floor' }),
        item('trimouter', <span className="tbe-mi-blank" />, 'Add trim to outer walls', trimOuter, { testid: 'trim-outer', tip: 'A trim along the map’s border walls in one step (Bevel, or the trim they share). Change it in the inspector' }),
        item('roundsel', <span className="tbe-mi-blank" />, 'Round corners of the picked walls…', () => setRoundAsk({ r: 0.5, smooth: false }), { disabled: !sel, testid: 'round-sel', tip: 'Round corners: the picked walls become one drawn shape with round corners, so balls roll round them' }),
        editable && item('rowabove', <span className="tbe-mi-blank" />, 'Insert row above', () => lineCmd('row', 'before'), { testid: 'row-above', tip: 'Insert row above: an empty row above the pointed or picked rows (as many as are picked); everything below moves down' }),
        editable && item('colleft', <span className="tbe-mi-blank" />, 'Insert column left', () => lineCmd('col', 'before'), { testid: 'col-left', tip: 'Insert column left: an empty column left of the pointed or picked columns; everything right of it moves right' }),
        editable && item('rowdel', <span className="tbe-mi-blank" />, 'Delete row', () => lineCmd('row', 'delete'), { testid: 'row-del', tip: 'Delete row: the pointed or picked rows go, everything below moves up' }),
        editable && item('coldel', <span className="tbe-mi-blank" />, 'Delete column', () => lineCmd('col', 'delete'), { testid: 'col-del', tip: 'Delete column: the pointed or picked columns go, everything right of them moves left' }),
        <hr key="h3" />,
        item('keep', <I.IKeep size={15} />, keep ? 'Paint over everything' : 'Keep existing (paint only empty floor)', () => setKeep(!keep), { keys: 'O', tip: keep ? 'Paint over everything: turns Keep existing off, so painting replaces what is there' : 'Keep existing: painting only fills empty floor and never replaces walls or pieces already there' }),
      );
    } else if (m === 'View') {
      out.push(
        item('header', focus ? <I.IHeaderDown size={15} /> : <I.IHeaderUp size={15} />, focus ? 'Show site header' : 'Hide site header', () => setEditorFocus(!focus), { tip: focus ? 'Show site header: brings back the site\'s top bar' : 'Hide site header: hides the site\'s top bar for more room to edit' }),
        item('panel', panelShown ? <I.IPanelOn size={15} /> : <I.IPanelOff size={15} />, panelShown ? 'Hide panel' : 'Show panel', togglePanel, { keys: '\\', tip: 'Side panel: the Map, Stamps, Check and Scripts tabs on the right. Hide it for a wider map.' }),
        item('panels', <I.IPanelOff size={15} />, panelsHidden() ? 'Show panels over the map' : 'Hide panels over the map', () => toggleAllPanels(), { keys: 'Tab', testid: 'hide-panels', tip: 'Panels over the map: folds every floating panel (tool settings, inspector, view filters) to a tab, so the whole map shows' }),
        item('view3d', <I3D />, '3D view', () => ed3.current!.toggle(), { keys: 'Shift+T', checked: on3d > 0, testid: 'view-3d', tip: '3D view: tilt and turn the map to build with heights and floors in sight. Every tool still works.' }),
        item('grid', <I.IGrid size={15} />, grid ? 'Hide grid' : 'Show grid', () => setGrid(!grid), { keys: 'G', tip: 'Grid: the lines between tiles on the map. Only in the editor, never in the game.' }),
        (canon.layers?.length ?? 0) > 0 && item('floors2', <IFloor size={15} />, otherFloors ? 'Hide other floors' : 'Show other floors', () => setOtherFloors(!otherFloors), { testid: 'other-floors', tip: 'Other floors: shows the map\'s other layers faintly under and over the one you\'re editing' }),
        item('viewf', <IconEye size={15} />, vf.open ? 'Hide view filters' : 'View filters (hide, lock, solo)', () => setVf({ ...vf, open: !vf.open }), { keys: 'Alt+V', testid: 'view-filters', tip: 'View filters: hide, lock or solo kinds of pieces, e.g. hide floors to see the walls, or lock walls so painting skips them' }),
        /* the last Play here run's path (editor/playHere.tsx): drawn on the map until cleared or the next run */
        <hr key="hpath" />,
        item('path', <span className="tbe-mi-blank" />, 'Last run path', () => setPlayTrailOn(!playTrailOn()), { checked: playTrailOn() && hasPlayTrail(), disabled: !hasPlayTrail(), testid: 'view-path', tip: 'Last run path: draws the path your ball took in your last Play here run' }),
        item('pathclear', <span className="tbe-mi-blank" />, 'Clear last run path', clearPlayTrail, { disabled: !hasPlayTrail(), testid: 'view-path-clear', tip: 'Clear last run path: removes that path from the map' }),
        <hr key="h2" />,
        item('fit', <I.IFit size={15} />, 'Fit to screen', fit, { keys: '0', tip: 'Fit to screen: zooms so the whole map fits' }),
        item('z100', <I.IZoomIn size={15} />, 'Zoom 100%', () => zoomTo(100), { keys: 'Ctrl+0', tip: 'Zoom 100%: back to the normal zoom' }),
        /* Scroll on the map: for a trackpad or mouse it guesses wrong (pinch zooms, Space or Ctrl + drag pans, always) */
        <hr key="h3" />,
        item('scroll-auto', <span />, 'Scroll: trackpad pans, wheel zooms', () => setScrollMode('auto'), { checked: scrollMode === 'auto', testid: 'view-scroll-auto', tip: 'Scroll on the map: two fingers on a trackpad pan, a mouse wheel zooms, a pinch zooms. Space or Ctrl + drag pans too' }),
        item('scroll-pan', <span />, 'Scroll pans the map', () => setScrollMode('pan'), { checked: scrollMode === 'pan', testid: 'view-scroll-pan', tip: 'Scroll pans the map: any scroll pans; pinch or Ctrl + scroll zooms' }),
        item('scroll-zoom', <span />, 'Scroll zooms', () => setScrollMode('zoom'), { checked: scrollMode === 'zoom', testid: 'view-scroll-zoom', tip: 'Scroll zooms: any scroll zooms about the pointer; Space or Ctrl + drag pans' }),
      );
    } else if (m === 'Play') {
      out.push(
        !isTouch() && item('here', <IconPlay size={14} />, 'Play here: click where to start', askStart, { keys: 'E', testid: 'play-here', tip: 'Play here: try the map with your own ball, right in the editor, starting where you click' }),
        !isTouch() && item('spawn', <IconPlay size={14} />, 'Play from the spawn', () => playHere('spawn'), { keys: 'Shift+E', tip: 'Play from the spawn: try the map with your own ball, starting at your team\'s spawn' }),
        item('bots', <IconPlay size={14} />, collabCode && editable ? 'Test with bots, everyone joins' : 'Test with bots', () => void testMap(), { disabled: busy || (!!collabCode && editable && collabStatus !== 'live'), tip: collabCode && editable ? 'Test with bots: everyone editing goes into a private game of this map with bots' : 'Test with bots: a private game of this map with bots, in the real game' }),
        /* a private game from the draft with invites to watch or edit, everyone in and out together (editor/playtest.tsx) */
        !viewing && !adminEdit && item('people-test', <IconPlay size={14} />, collabRole === 'viewer' ? 'Playtest' : 'Playtest with people', () => (collabRole === 'viewer' ? setModal('playtest') : void startPlaytest()), { disabled: busy || ptBusy, testid: 'playtest-people', tip: collabRole === 'viewer' ? 'Playtest: join the group game of this map' : 'Playtest with people: a private game of this draft; people you invite join it to play, watch or edit' }),
        item('playtest', <IconBot size={15} />, 'Bot playtest', requestBotPlaytest, { tip: 'Bot playtest: expert bots play one quick game on the map, unsaved changes too, and the Check tab shows how it went and where they went' }),
        item('check', <I.IAlert size={15} />, 'Check the map', () => openTab('check'), { tip: 'Check the map: problems that stop it working and ways to make it better, in the Check tab' }),
      );
    } else if (m === 'Share') {
      out.push(
        !collabCode && editable && !viewing && item('invite', <I.IShare size={15} />, 'Invite to edit', me ? () => void openPeople() : () => void invite(), { tip: 'Invite to edit: share this map with people so they can edit it with you, live' }),
        collabDoc && !linkInfo && !(collabStatus === 'ended' && collabRole !== 'owner') && item('people', <I.IShare size={15} />, 'People', () => setModal('people'), { tip: 'People: who can edit or watch this map, and inviting more' }),
        collabCode && !collabDoc && collabRole !== 'viewer' && item('cinvite', <I.IShare size={15} />, ptKeys ? 'Copy editor link' : 'Copy invite link', () => void invite('edit'), { tip: 'Copies a link: anyone with it can edit this map with you' }),
        collabCode && !collabDoc && ptKeys && item('vinvite', <IconEye size={15} />, 'Copy viewer link', () => void invite('view'), { testid: 'copy-viewer-link', tip: 'Copy viewer link: anyone with it can watch and join the playtest, but not edit' }),
        collabCode && !collabDoc && item('leave', <span className="tbe-mi-blank" />, 'Leave session', leaveCollab, { tip: 'Leave session: stop editing together and go back to your own draft' }),
        shareId && item('share', <I.IShare size={15} />, 'Share for testing', () => setModal('share'), { tip: 'Share for testing: a link anyone can use to look at the map, test it with bots and remix it' }),
        pubRow && item('link', <IconCopy size={15} />, 'Copy map link', () => {
          void navigator.clipboard?.writeText(`${location.origin}/map/${encodeURIComponent(pubRow.id)}`);
          setMsg({ text: 'Link copied' });
        }, { tip: 'Copy map link: copies the link to this map\'s public page' }),
      );
    } else if (m === 'Help') {
      out.push(
        item('tour', <I.ITour size={15} />, 'Tutorial', openTutorial, { tip: 'Tutorial: build a small capture the flag map step by step; each step moves on when you do it' }),
        item('keys', <I.IKeys size={15} />, 'Keyboard shortcuts', () => setModal('help'), { keys: '?', tip: 'Keyboard shortcuts: every key the editor uses, plus how to draw walls and add floors' }),
        item('floors', <IFloor size={15} />, 'Floors and planes', () => setModal('help'), { tip: 'Floors and planes: how to stack floors (bridges, tunnels) or add a parallel arena, and link them with stairs and portals' }),
      );
    }
    return out.filter(Boolean) as React.ReactNode[];
  };

  /* Classic mode on: the map's Classic setting with it (on the ground), and the tool back to one it keeps. Off: the full
     editor, and the map's setting off too (the Map tab can turn it on again); nothing on the map changes. */
  const setClassicMode = (on: boolean) => {
    setClassicModeState(on);
    writeClassicMode(on);
    if (on && !CLASSIC_TOOLS.has(tool)) setToolState('pointer');
    if (on && layerRef.current) switchLayer(0);
    const c = canonNow();
    if (editable && !!c.classic !== on) commit(swapLayer({ ...c, classic: on ? true : undefined }, layerRef.current));
    const n = on ? notClassicCount(c) : 0;
    setMsg({ text: on ? (n ? `Classic mode. ${n} on this map ${n === 1 ? 'isn\'t' : 'aren\'t'} classic.` : 'Classic mode: classic pieces and tools only.') : 'All pieces: every piece and tool.' });
  };
  /* the badge's Strip to classic: everything the classic game doesn't have, out, after a confirm */
  const stripClassic = async () => {
    const n = notClassicCount(canonNow());
    if (!n || !editable) return;
    if (!(await confirmUi(`Strip ${n} ${n === 1 ? 'thing' : 'things'} the classic game doesn't have? Walls stay walls, the rest becomes floor. Undo brings them back.`, { ok: 'Strip to classic', danger: true }))) return;
    const c = stripToClassic(canonNow());
    if (layerRef.current) switchLayer(0);
    commit(swapLayer(c, layerRef.current));
    setMsg({ text: 'Stripped to classic.' });
  };
  const startNew = async (next: MapDef, note?: string) => {
    if (!(await okToReplace())) return false;
    await flush();
    withNewTab(() => openDoc(next, { draftId: null, dirty: true }));
    setModal(null);
    if (note) setMsg({ text: note });
    return true;
  };
  /* a fresh map in a new tab (your default, or a template): nothing is saved of it until its first edit */
  const startFresh = async (next: MapDef, note?: string) => {
    if (!(await okToReplace())) return false;
    await flush();
    withNewTab(() => openDoc(next, { draftId: null, dirty: false }));
    setModal(null);
    if (note) setMsg({ text: note });
    return true;
  };
  /* a mode's template (editor/modeTemplates.ts) as a new map, with its hint of what makes the mode */
  const startTemplate = async (t: { name: string; make: () => MapDef; needs?: string }) => {
    const ok = await startNew(t.make(), `Started from the ${t.name} template. Make it yours.`);
    if (ok && t.needs) setTplHint({ tid: activeTidRef.current, text: t.needs });
    return ok;
  };
  /* ---------- your default and your templates (editor/newDefault.ts) ---------- */
  const [newDef, setNewDefState] = useState<NewDefault>(readDefault);
  const setNewDef = (d: NewDefault) => { writeDefault(d); setNewDefState(d); setMsg({ text: `Your default for + is now ${defaultWords(d, modeWord)}.` }); };
  const [myTemplates, setMyTemplates] = useState<TemplateRow[] | null>(null);
  const loadTemplates = async () => {
    try {
      setMyTemplates(await listTemplates(!!me));
    } catch {
      setMyTemplates([]);
    }
  };
  useEffect(() => { if (modal === 'new') void loadTemplates(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [modal, me?.id]);
  /* the map your default makes */
  const defaultMap = async (d: NewDefault): Promise<MapDef | null> => {
    if (d.k === 'blank') return blankFrom(d.w, d.h, d.mode, d.fill);
    if (d.k === 'builtin') {
      const t = TEMPLATES.find((q) => q.id === d.id) ?? MODE_TEMPLATE_BY_ID[d.id];
      return t ? t.make() : null;
    }
    const m = await getTemplate(!!me, d.id);
    return m ? fromTemplate(m) : null;
  };
  /* +, Ctrl/Cmd+N: a map at once from your default (a template gone: the first default, said so) */
  const newFromDefault = async () => {
    if (playing) return setMsg({ text: 'Back to the editor first (E).' });
    let m = await defaultMap(newDef);
    let note: string | undefined;
    if (!m) {
      m = (await defaultMap(FIRST_DEFAULT))!;
      note = `${newDef.k === 'mine' ? `Your template ${newDef.name}` : 'Your default'} isn't there any more, so this is the standard map. Pick a new default in File › New map….`;
    }
    await startFresh(m, note);
  };
  /* File › Save as template…: the open map, as a private starting copy */
  const saveAsTemplate = async () => {
    const name = await promptUi('Name this template', canonNow().name || 'My template');
    if (name === null) return;
    const n = name.trim().slice(0, 40);
    if (!n) return setMsg({ text: 'Give it a name.', err: true });
    try {
      await saveTemplate(!!me, n, canonNow());
      setMsg({ text: `Saved ${n} as a template. It’s in New map, under Your templates.` });
      if (modal === 'new') void loadTemplates();
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
  };
  const importJson = async (file: File) => {
    try {
      const d = JSON.parse(await file.text()) as MapDef;
      if (!Array.isArray(d.tiles)) throw new Error('That file is not a TagBalls map.');
      await startNew({ ...blankMap(), ...d, id: 'new' }, `Loaded ${d.name ?? 'map'}.`);
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
  };
  const [fmInput, setFmInput] = useState('');
  /* why the last Fortunate Maps import failed, under its box (a toast would be behind the New map window) */
  const [fmErr, setFmErr] = useState('');
  const loadImport = async (r: ImportResult) => {
    const notes = [...r.warnings, ...r.errors];
    if (!(await startNew(r.def))) return false;
    setMsg({ text: `Imported ${r.def.name}${r.def.author ? ` by ${r.def.author}` : ''}.${notes.length ? ' ' + notes.join('. ') + '.' : ' Ready to test.'}`, err: r.errors.length > 0 });
    return true;
  };
  /* a Fortunate Maps link or number: true once it's open */
  const importFm = async (input = fmInput, gravity = false, hints: ImportHints = {}) => {
    setBusy(true);
    setFmErr('');
    let ok = false;
    try {
      const got = await importFortunate(input);
      const g = gravity ? { ...got, ...withGravity(got) } : got;
      const r = { ...g, ...withHints(g, hints) };
      ok = await loadImport(r);
      if (ok) setFmBar({ key: docKey.current, name: r.def.name, author: r.def.author ?? '', url: r.url });
    } catch (e) {
      setFmErr((e as Error).message);
    }
    setBusy(false);
    return ok;
  };
  const importPng = async (files: FileList) => {
    try {
      await loadImport(await importFiles(files));
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
  };

  /* the palette's tab (a section of editor/palette.ts, or All), remembered here, and a search across every section */
  const [palTab, setPalTabState] = useState<string>(() => {
    try {
      const v = localStorage.getItem('tb.editor.palTab') || 'All';
      /* tabs named after the old groups */
      const old: Record<string, string> = { Basics: 'Walls', Movement: 'Pieces', Teams: 'Flags', Moving: 'Hazards' };
      const t = old[v] ?? v;
      return PAL_TABS_ED.includes(t) ? t : 'All';
    } catch {
      return 'All';
    }
  });
  const setPalTab = (g: string) => {
    setPalTabState(g);
    try {
      localStorage.setItem('tb.editor.palTab', g);
    } catch {
      /* this visit only */
    }
  };
  const [palQuery, setPalQuery] = useState('');
  const palSearchRef = useRef<HTMLInputElement>(null);
  /* Tools with a picker of their own (Draw wall, free objects, contraptions, tracks, race course, mode pieces, map art)
     fold the palette to a strip on desktop, unless the tool was picked from the palette or it's opened again */
  const [palOpenFor, setPalOpenFor] = useState<Tool | null>(null);
  const palClickAt = useRef(0);
  useEffect(() => { if (performance.now() - palClickAt.current < 400) setPalOpenFor(tool); }, [tool]);
  /* (not while the Pointer has handed a click to a piece's tool: the map mustn't jump under the pointer) */
  const palFolded = layout === 'wide' && editable && PICKER_TOOLS.has(tool) && palOpenFor !== tool && !ptrDelegate.current;
  /* folding or opening the palette moves the map's left edge: the view moves back, so the map stays put on screen */
  const stageLeft = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const left = el.getBoundingClientRect().left;
    const was = stageLeft.current;
    stageLeft.current = left;
    if (was !== null && Math.abs(was - left) > 0.5) setView(view.current.s, view.current.x + was - left, view.current.y);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [palFolded]);
  const palListRef = useRef<HTMLDivElement>(null);
  const groups = TILE_GROUPS;
  /* What each section shows for the tab and the search: its tiles, and the entries with no tile of their own (the
     Moving pieces with the hazards, contraptions and the elastic band, the free objects and the Sign tool). */
  /* the Mode pieces this map's mini-game reads (shared/minis/marks.ts) */
  /* (the Goal on flag maps, and coins on a Reach the goal map: shared/goal.ts) */
  const goalMap = GOAL_ON && !!def.goal && (def.mode === 'ctf' || def.mode === 'nf');
  const markKinds: MarkKind[] = useMemo(() => [...new Set<MarkKind>([...(GOAL_ON && (def.mode === 'ctf' || def.mode === 'nf') ? ['goal'] as MarkKind[] : []), ...(goalMap ? ['coin'] as MarkKind[] : []), ...(def.mode === 'mini' && def.mini ? MINI_BY_ID[def.mini]?.marks ?? [] : []), 'life', ...(def.gravity || !BOOST_LIVE ? [] : ['boost', 'boostbig'] as MarkKind[])])], [def.mode, def.mini, def.gravity, goalMap]);
  const palSections = useMemo(() => {
    const q = palQuery.trim();
    const moving = [
      { id: 'track' as const, name: 'Track', tip: 'A path for saws, lasers, platforms and moving floors to ride (T).' },
      { id: 'platform' as const, name: OBJ.platform.name, tip: OBJ.platform.tip },
      { id: 'mfloor' as const, name: OBJ.mfloor.name, tip: OBJ.mfloor.tip },
    ];
    /* (moving pieces and the band are listed with the hazards and contraptions; the free sign is the Sign tool's) */
    const objs = KIND_ORDER.filter((k) => k !== 'platform' && k !== 'mfloor' && k !== 'band' && k !== 'sign' && OBJ[k]);
    const solo = (chars: string[]) => (vf.solo && vf.palette ? chars.filter((ch) => paletteKind(vf, LEGEND[ch]?.group ?? 'Basics', [ch]).length) : chars);
    const classic = !!def.classic || classicMode;
    return PAL_SECTIONS.filter((sec) => q || palTab === 'All' || palTab === sec.id).map((sec) => {
      const has = (text: string) => matches(q, `${text} ${sec.name}`);
      const tiles = solo(sectionTiles(sec.id, groups)).filter((ch) => (!classic || isClassicTile(ch)) && has(`${LEGEND[ch].name} ${LEGEND[ch].tip ?? ''} ${LEGEND[ch].group} ${aliasOf(ch)}`));
      /* a classic compatible map: classic tiles only (no curved walls, objects, contraptions or mode pieces) */
      if (classic) return { ...sec, tiles, walls: false, moving: [], cts: [], marks: [], race: false, band: false, objs: [], sign: false };
      return {
        ...sec,
        tiles,
        walls: sec.id === 'Walls',
        moving: sec.id === 'Hazards' ? moving.filter((m) => has(`${m.name} ${m.tip} moving`)) : [],
        cts: sec.id === 'Contraptions' ? CT_PALETTE.filter((m) => has(`${m.name} ${m.tip} contraption`)) : [],
        /* Mode pieces: the mini-game's own (markTool.tsx), and the Race course tool on a race map */
        marks: sec.id === 'Mode' ? markKinds.filter((k) => has(`${MARKS[k].name} ${MARKS[k].tip} mode piece`)) : [],
        race: sec.id === 'Mode' && def.mode === 'race' && has('Race course start finish checkpoint line'),
        band: sec.id === 'Contraptions' && has(`${OBJ.band.name} ${OBJ.band.tip} rubber slingshot trampoline wall contraption`),
        objs: sec.id === 'Objects' ? objs.filter((k) => has(`${OBJ[k].name} ${OBJ[k].tip} free object anywhere angle`)) : [],
        sign: sec.id === 'Objects' && has('Sign note text message read board'),
      };
    });
  }, [groups, palTab, palQuery, vf, markKinds, def.mode, def.classic, classicMode]);
  /* the wall shapes, styles and pieces (WallPalette) search themselves; this says whether any of them match */
  const wallsMatch = !palQuery.trim() || ['shapes curved round wall', 'wall style texture trim border', 'material rubber cushion sticky slick'].some((t) => matches(palQuery, t));
  const palEmpty = palSections.every((x) => !x.tiles.length && !x.moving.length && !x.cts.length && !x.band && !x.objs.length && !x.sign && !x.marks.length && !x.race) && !(palQuery.trim() && wallsMatch);
  /* a tile picked some other way ([ ], typed, the eyedropper) shows its tab */
  const tileSeen = useRef(tile);
  useEffect(() => {
    if (tileSeen.current === tile) return;
    tileSeen.current = tile;
    if (palTab === 'All' || palQuery) return;
    const g = sectionOfTile(tile);
    if (g !== palTab) setPalTab(g);
  }, [tile]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a new tab or search starts at the top of the list */
  useEffect(() => { if (palListRef.current) palListRef.current.scrollTop = 0; }, [palTab, palQuery]);

  /* A hazard's inspector asked for a track (trapEdit.tsx): the Track tool picks one on the map or lays a new one, then
     `apply` puts its id on the map as it is by then, and the tool it came from comes back. */
  const askTrack = (mode: 'pick' | 'draw', apply: (d: MapDef, id: string) => MapDef) => {
    const back = tool === 'track' ? 'pointer' : tool;
    const keepSel = selRef.current;
    trackBack.current = (id) => {
      trackBack.current = () => {};
      if (id) {
        wallHost.current.commit(apply(defRef.current, id));
        setMsg({ text: 'On its track.' });
      }
      setToolState(back);
      if (keepSel) setSel(keepSel);
    };
    setTool('track');
    trackTool.current!.begin(mode, (id) => trackBack.current(id));
  };
  /* one picked element's inspector: docked in the side panel, or over the canvas when the panel is below it */
  /* with the Pointer, or a selection made for you with another tool (showAuto) */
  const inspecting = !floating && sel && editable && (tool === 'pointer' || sel === autoSel.current);
  const inspector = inspecting && sel.w === 1 && sel.h === 1 ? (
    <Inspector
      docked={layout !== 'mid'}
      def={def}
      at={[sel.x, sel.y]}
      icon={<TileIcon ch={def.tiles[sel.y]?.[sel.x] ?? '#'} />}
      picking={picking}
      onChange={(next, group) => commit(next, group)}
      onPick={setPicking}
      onSelect={(q) => {
        setPicking(null);
        (tool === 'pointer' ? setSel : showAuto)({ x: q[0], y: q[1], w: 1, h: 1 });
        centerOn(q, view.current.s);
        edSfx.select();
      }}
      onClose={() => { setPicking(null); setSel(null); }}
      onTrack={askTrack}
      onSelectWalls={selectWalls}
      onSelectLike={() => selectLike([sel.x, sel.y])}
      note={(() => {
        const st = stairState(canon, layer, sel.x, sel.y);
        if (st === 'ok') return null;
        const t = stairTo(canon, layer, sel.x, sel.y), down = t < layer;
        return (
          <div className="tbe-insp-warn" data-testid="stair-warn">
            <span>{st === 'none' ? (down ? 'Nothing below the ground: stairs down go on an upper floor.' : 'No floor above yet, so these stairs lead nowhere.') : `They come out in a wall on ${layerLabel(canon, t)}.`}</span>
            {!(st === 'none' && down) && (
              <button className="btn sm" onClick={() => (st === 'none' ? addFloorAbove(layer, sel.x, sel.y) : openStairLanding(layer, sel.x, sel.y))}>
                {st === 'none' ? 'Add a floor above' : 'Open the landing'}
              </button>
            )}
          </div>
        );
      })()}
    />
  ) : inspecting ? (
    /* several picked: the settings conveyors, bumpers and holes among them share (none: nothing shows) */
    <GroupInspector
      docked={layout !== 'mid'}
      def={def}
      cells={selCells(sel)}
      icon={(() => { const chs = selCells(sel).map((c) => def.tiles[c[1]]?.[c[0]] ?? '#'); return <TileIcon ch={chs.find((c) => c !== '.' && c !== ' ') ?? chs[0] ?? '#'} />; })()}
      onChange={(next) => commit(next)}
      onClose={() => setSel(null)}
      onSelectWalls={selectWalls}
      onSelectLike={() => { const c = selCells(sel).find((q) => !isEmptyCell(def, q)); if (c) selectLike(c); }}
    />
  ) : null;
  /* live edit (editor/liveEdit.tsx): the overlay over Play here and group playtests, on this editor's state and ops */
  const liveHost: LiveHost | null = !editable ? null : {
    def,
    defNow: () => defRef.current,
    commit: (n, g) => commit(n, g),
    paint: (cells, erase, group, first) => {
      const d = defRef.current, ch = erase ? '.' : tile;
      const again = first && !erase && cells.length === 1 && d.tiles[cells[0][1]]?.[cells[0][0]] === ch ? cyclePieceOpt(d, cells[0][0], cells[0][1]) ?? cycleTrapDir(d, cells[0][0], cells[0][1]) : null;
      let next = again ?? paint(d, cells, ch, symRef.current, erase ? 'plain' : matRef.current, only(ch));
      if (erase) next = unfloor(d, next, cells);
      if (first && ch === 'P' && next !== d) next = autoLinkExit(next, cells[0], lastPortal.current);
      if (first && ch === 'p' && next !== d) lastPortal.current = cells[0];
      commit(next, group);
    },
    erase: (cells, stroke) => eraseStroke(stroke, cells),
    eraseSize: eraser.size,
    setEraseSize: (n) => setEraser({ ...eraser, size: (ERASE_SIZES as readonly number[]).includes(n) ? (n as EraseSize) : 1 }),
    undo,
    redo,
    canUndo: undoStack.current.length > 0,
    canRedo: redoStack.current.length > 0,
    tile,
    pickTile: (ch) => { setTile(ch); setWallBrush(null); },
    recent,
    tileIcon: (ch, big) => <TileIcon ch={ch} big={big} />,
    sym: () => symRef.current,
    picking: !!picking,
    finishPick,
    inspector: (at, close) => (
      <Inspector
        docked
        def={def}
        at={at}
        icon={<TileIcon ch={def.tiles[at[1]]?.[at[0]] ?? '#'} />}
        picking={picking}
        onChange={(next, group) => commit(next, group)}
        onPick={setPicking}
        onSelect={() => {}}
        onClose={() => { setPicking(null); close(); }}
      />
    ),
    say: (text, err) => setMsg({ text, err }),
    layerName: (canon.layers?.length ?? 0) > 0 ? layerLabel(canon, layer) : null,
  };
  /* the coaches (the tutorial, and the quick start for a new map): under the side panel, or over the map when the
     panel is folded away or a sheet */
  const coachDocked = layout === 'wide' && !panelOff;
  const tutorial = (
    <Tutorial
      offer={editable && !adminEdit && !collabCode}
      ctx={{ def, parsed, modal, newTab, tab, errors: errors.length, signedIn: me === undefined ? null : !!me, canShare: !!shareId }}
    />
  );
  /* the quality badge draws again only when its score does (a stable "How it's scored", the scored map's mode) */
  const openTabRef = useRef(openTab);
  openTabRef.current = openTab;
  const qualityMore = useCallback(() => openTabRef.current('check'), []);
  /* (the wall palette's handlers keep their identity, so it draws again only when its own props change) */
  const wpSetBrush = useLatest((b: WallBrush | null) => { setWallBrush(b); if (b && NO_BRUSH.has(tool)) setTool(painterRef.current.kind); requestDraw(); if (b) pickedFromSheet(); });
  const wpDraw = useLatest(() => { setTool(tool === 'draw' ? 'paint' : 'draw'); pickedFromSheet(); });
  const wpPreset = useLatest((id: string) => { setTool('draw'); withTool('draw', () => drawTool.current?.setMode('prim', undefined, id)); pickedFromSheet(); });
  const quickStart = <QuickStart def={checked.canon} parsed={parsed} show={docReady && editable && !adminEdit && !collabCode && !viewing && !tutorialOn} touch={isTouch()} />;
  const toolInfo = TOOLS.find((t) => t.id === tool)!;
  /* Draw wall's properties in the side panel (wide screens with the panel shown), else floating over the map */
  const cadDocked = tool === 'draw' && editable && layout === 'wide' && !panelOff;
  /* the placing tools' panels (free objects, tracks, race course, mode pieces, map art, contraptions): at the top of the
     side panel when it's beside the map, like Draw wall's, so they never cover the map; floating over it otherwise */
  /* (the big tools' files, once in: editor/toolLoad.ts) */
  const CadM = toolMods.draw, ObjM = toolMods.obj, CtM = toolMods.ct, ArtM = toolMods.art, DecM = toolMods.decor, HintM = toolMods.hint;
  const toolPanel = !editable ? null
    : tool === 'obj' && objTool.current && ObjM ? <ObjM.ObjPanel tool={objTool.current} def={def} onTrack={askTrack} />
    : tool === 'track' && trackTool.current ? <TrackPanel tool={trackTool.current} def={def} />
    : tool === 'race' && raceTool.current ? <RacePanel tool={raceTool.current} def={def} />
    : tool === 'height' && heightTool.current ? <HeightPanel tool={heightTool.current} def={def} />
    : tool === 'mark' && markTool.current ? <MarkPanel tool={markTool.current} def={def} kinds={markKinds} />
    : tool === 'art' && artTool.current && ArtM ? <ArtM.ArtPanel tool={artTool.current} def={def} />
    : tool === 'decor' && decorTool.current && DecM ? <DecM.DecorPanel tool={decorTool.current} def={def} />
    : tool === 'hint' && hintTool.current && HintM ? <HintM.HintPanel tool={hintTool.current} def={def} />
    : tool === 'ct' && ctTool.current && CtM ? <CtM.CtPanel tool={ctTool.current} def={def} />
    : null;
  const toolDocked = !!toolPanel && layout === 'wide' && !panelOff;
  /* The Tool tab's rule: a tool with options (Draw wall and the placing tools: what to place is a choice) opens it,
     whichever tab you were on; picking something on the map opens it from the Map tab only (Stamps, Check and Scripts
     were chosen on purpose, so they stay, and the Tool tab shows a dot). Opened that way, it goes back to that tab
     once there's nothing to show (Esc, or a tool without options). Changing tool or selection while it's open never
     moves you, and a Tool tab you clicked yourself stays. */
  /* (layout effects: a passing state, like the hint between two picks, is never painted) */
  const toolOpts = cadDocked || toolDocked;
  const toolSel = layout === 'wide' && !!inspector;
  const toolHas = toolOpts || toolSel;
  const shownTab: Tab | 'tool' = layout === 'wide' && toolTab ? 'tool' : tab;
  useLayoutEffect(() => {
    if (toolOpts && !toolTab) { toolTabAuto.current = true; setToolTab(true); }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [tool, toolOpts]);
  const hadSel = useRef(false);
  useLayoutEffect(() => {
    const was = hadSel.current;
    hadSel.current = toolSel;
    if (toolSel && !was && !toolTab && tab === 'map') { toolTabAuto.current = true; setToolTab(true); }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [toolSel]);
  useLayoutEffect(() => {
    if (toolTab && toolTabAuto.current && !toolHas) { toolTabAuto.current = false; setToolTab(false); }
  }, [toolTab, toolHas]);
  /* the wire's first end, on whichever layer it is */
  const linkCh = linkFrom ? layerTiles(def, (linkFrom as MapCell)[2] ?? 0)[linkFrom[1]]?.[linkFrom[0]] : undefined;
  const hint = collabDoc && collabStatus === 'ended'
    ? 'Not connected. Drag to look around.'
    : collabDoc && collabRole === 'viewer'
      ? 'View only. Edits show up here live.'
      : !editable
    ? 'Drag to look around. Remix to make your own copy.'
    : floating === 'paste'
      ? 'Click to place. Shift-click keeps going. Esc cancels'
      : rowsMode
        ? 'Rows and columns: + on the top or left edge inserts one there, − deletes that line'
      : tool === 'pointer' && picking
        ? { pair: 'Click its partner portal.', oneway: 'Click where it sends you.', addexit: 'Click another place it can send you.', button: 'Click a button.', target: 'Click a gate or bomb.' }[picking.kind]
      : tool === 'erase' && (eraseFloors || altDown)
        ? 'Erasing everything, the floor too'
      : tool === 'erase' && eraseMode === 'floor'
        ? 'Erasing only the floor'
      : tool === 'wire'
        ? !linkFrom ? 'Click a button, portal or swap pad'
          : linkCh === 'p' ? 'Now click its partner portal or an exit'
          : linkCh === '-' ? 'Now click its partner swap pad' : 'Now click what it controls'
        : tool === 'pointer' && editable ? `Selecting: ${filterText(selFilter)}. ${toolInfo.hint}` : toolInfo.hint;
  const docPending = collab.current?.sync?.pending.length ?? 0;
  const saveLabel = viewing
    ? 'Viewing'
    : lockedOn
    ? 'Open in another tab'
    : collabDoc
      ? collabStatus === 'ended'
        ? 'Not connected'
        : collabRole === 'viewer'
          ? 'View only'
          : collabStatus !== 'live'
            ? 'Connecting…'
            : docPending
              ? 'Saving…'
              : `Saved for everyone${docSaved ? ` · ${ago(docSaved)}` : ''}`
    : !me
      ? `Saved on this device${localSaved ? ` · ${ago(localSaved)}` : ''}`
      : save.state === 'saving'
        ? 'Saving…'
        : save.state === 'offline'
          ? 'Offline · saved on this device'
          : save.state === 'error'
          ? 'Not saved'
          : dirty.current
            /* (autosave takes it within a few seconds) */
            ? 'Saving…'
            : save.state === 'saved' || draftId
              ? `Saved${save.at ? ` · ${ago(save.at)}` : ''}`
              : 'Not saved yet';
  const credit = def.source;
  /* your published map: says so, with a link to its page (the draft is the copy you edit and Update from) */
  const pubRow = ownPublished && !viewing ? mine?.maps.find((m) => m.id === def.id) : undefined;
  const pubState = pubRow ? (pubRow.visibility === 'private' ? 'Published, private' : pubRow.visibility === 'unlisted' ? 'Published, unlisted' : 'Published') : '';

  /* a map tab's badge: someone else's map, an admin edit, a live session */
  const tabKind = (t: TabRow): 'view' | 'admin' | 'live' | undefined => {
    const on = t.tid === activeTid, m = tabMem.current.get(t.tid);
    if (on ? viewing : m ? m.viewing : /[?&]map=/.test(t.url) && !t.k) return 'view';
    if (on ? adminEdit : m ? m.admin : /[?&]admin=/.test(t.url)) return 'admin';
    if (on ? collabCode : /[?&]collab=/.test(t.url)) return 'live';
    return undefined;
  };
  /* in Classic mode, how many things on the map aren't classic (the badge beside the switch) */
  /* (a big map: on the settled map, as the checks: a whole-map count on every render was about 50 ms on 739 by 505) */
  const classicOf = bigMap ? checked.canon : canon;
  const classicBad = useMemo(() => (classicMode ? notClassicCount(classicOf) : 0), [classicMode, classicOf]);
  /* The header keeps one row. As room runs out the name shortens (ellipsis, not under 140px), then Published folds to
     its globe, the six menus into one, the save status to its cloud, Beta goes, All pieces says All, a save
     state with nothing to say steps aside, the History button folds into Edit > History, and last the Classic | All
     switch says C | A (editor.css data-squeeze). */
  useLayoutEffect(() => {
    const top = topRef.current;
    if (!top) return;
    const fit = () => {
      for (let s = 0; s <= 8; s++) {
        top.dataset.squeeze = Array.from({ length: s }, (_, i) => i + 1).join(' ');
        const nm = top.querySelector<HTMLElement>('.tbe-name, .tbe-name-ro');
        const short = !!nm && nm.offsetWidth > 0 && nm.clientWidth + 1 < Math.min(140, nm.scrollWidth);
        /* (the title running over the menus beside it doesn't widen the header: count its own overflow too) */
        const title = top.querySelector<HTMLElement>('.tbe-title');
        const over = !!title && title.scrollWidth > title.clientWidth + 1;
        if (top.scrollWidth <= top.clientWidth && !short && !over) break;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(top);
    return () => ro.disconnect();
  }, [saveLabel, pubState, def.name, nameDraft !== null, viewing, editable, collabCode, collabRole, collabStatus, peers.length, !!pt, !!adminEdit, focus, layout, online, classicMode, classicBad > 0]);
  /* The Paint control (PAINTER), by the pieces: how the piece goes down, Draw's brush size beside it. Painters the
     piece doesn't take are there but off. In the Eraser's panel: the way it erases. */
  /* (the brush's card above the pieces list: grows to the tallest it has been, never shrinks back, see the JSX) */
  const cardBox = useRef<HTMLDivElement>(null);
  const cardIn = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const inner = cardIn.current, box = cardBox.current;
    if (!inner || !box || typeof ResizeObserver === 'undefined') return;
    let max = 0;
    /* (before the frame is painted, so the list never shows in its old place) */
    const ro = new ResizeObserver(() => { const h = inner.offsetHeight; if (h > max) { max = h; box.style.minHeight = `${h}px`; } });
    ro.observe(inner);
    return () => { ro.disconnect(); box.style.minHeight = ''; };
  }, [layout, editable]);
  /* the Recent row: only pieces this mode lists */
  const recentHere = recent.filter(palOk);
  /* the side panel's tabs from the keyboard, as tabs go: arrows to the next or previous (round), Home and End */
  const tabKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[j].focus();
    tabs[j].click();
  };
  const painterEl = (forErase: boolean) => {
    const kinds = paintKinds(), pa = paintAs(tool), cur = forErase ? painter.kind : isPaintTool(pa) ? pa : null;
    const sized = !forErase && kinds.size === PAINT_TOOLS.length;
    return (
      <div className="tbe-painter" data-testid={forErase ? 'erase-painter' : 'painter'}>
        <div className="tbe-painter-head">
          <span className="muted small">{forErase ? 'Erase as' : 'Paint as'}</span>
          <b className="small" data-testid="painter-now">{cur ? `${PAINTER[cur].name}${cur === 'paint' && sized && painter.size > 1 ? ` ${painter.size}×${painter.size}` : ''}` : ''}</b>
        </div>
        <div className="tbe-painter-row">
          <div className="tbe-insp-seg tbe-painter-kinds" role="group" aria-label={forErase ? 'Erase as' : 'Paint as'}>
            {PAINT_TOOLS.map((k) => {
              const off = !forErase && !kinds.has(k), Ico = PAINTER[k].icon;
              return (
                <button key={k} className={cur === k ? 'on' : ''} aria-pressed={cur === k} aria-label={PAINTER[k].name} data-testid={`painter-${k}`} disabled={off}
                  data-tip={off ? `${PAINTER[k].name}: this piece goes down one at a time` : `${PAINTER[k].name}: ${forErase ? (k === 'paint' ? 'drag to erase' : k === 'fill' ? 'click to erase an area' : PAINTER[k].tip) : PAINTER[k].tip} · ${PAINTER[k].key}`}
                  onClick={() => (forErase ? setPainter({ ...painter, kind: k }) : setTool(k))}>
                  <Ico size={17} />
                </button>
              );
            })}
          </div>
          {!forErase && <span className="muted small tbe-painter-brush">Brush</span>}
          {!forErase && (
            <div className="tbe-insp-seg tbe-painter-size" role="group" aria-label="Brush size">
              {PAINT_SIZES.map((n) => (
                <button key={n} className={sized && painter.size === n ? 'on' : ''} aria-pressed={sized && painter.size === n} data-testid={`painter-size-${n}`} disabled={!sized}
                  data-tip={sized ? `Draw brush ${n}×${n} tiles · Alt+[ ]` : 'Brush size: this piece goes down one at a time'}
                  onClick={() => { setPainter({ ...painter, size: n }); if (tool !== 'paint') setTool('paint'); }}>{n}</button>
              ))}
            </div>
          )}
        </div>
        {!forErase && (
          <label className="tbe-insp-check tbe-painter-after" data-testid="painter-after" data-tip="Select after painting: a line, box, outline or a piece placed one at a time is selected, so you can drag it or press Delete. Painting somewhere else just paints">
            <input type="checkbox" checked={painter.after} onChange={(e) => setPainter({ ...painter, after: e.target.checked })} /> Select after painting
          </label>
        )}
      </div>
    );
  };
  const headerEl = (
      <header className="tbe-top" ref={topRef}>
        <button className="tbe-ibtn tbe-focus" data-tip={focus ? 'Show header: brings back the site\'s top bar' : 'Hide header: hides the site\'s top bar for more room to edit'} aria-label={focus ? 'Show header' : 'Hide header'} aria-pressed={focus} data-testid="focus-toggle" onClick={() => setEditorFocus(!focus)}>
          {focus ? <I.IHeaderDown size={18} /> : <I.IHeaderUp size={18} />}
        </button>
        {/* one row: the name (plain text; click to rename), the save status, published, Beta. As room runs out the
            labels fold to their icons (data-squeeze, below) */}
        <div className="tbe-title">
          {viewing ? (
            <h1 className="tbe-name-ro" title={def.name}>{def.name}</h1>
          ) : (
            <span className={`tbe-name-wrap${editable ? '' : ' ro'}`} data-v={nameDraft ?? def.name}>
              <input ref={nameRef} className="tbe-name" data-tut="name" aria-label="Map name" data-tip={editable && nameDraft === null ? `${def.name}: click to rename · F2` : undefined} value={nameDraft ?? def.name} maxLength={40} readOnly={!editable} spellCheck={false} onMouseDown={(e) => !editable && e.preventDefault()} onFocus={() => editable && setNameDraft(def.name)} onChange={(e) => setNameDraft(e.target.value)} onBlur={endRename} onKeyDown={(e) => { if (e.key === 'Escape') nameCancel.current = true; if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} />
            </span>
          )}
          {viewing ? (
            <span className="tbe-by">{(() => { const c = mapCredit(def); return <>by <b>{c.by || 'unknown'}</b>{c.importedBy ? <> · {c.credited ? 'posted' : 'imported'} by <b>{c.importedBy}</b></> : null}{c.remixOf ? <> · remix of {c.remixOf}</> : null}</>; })()}</span>
          ) : (
            <span className={`tbe-save ${save.state}${dirty.current ? ' dirty' : ''}`} title={`${saveLabel}. ${save.err ?? (me ? 'Saves to your account' : 'Saves on this device')}`} data-testid="save-status">
              <I.ICloud size={14} />
              <span className="tbe-save-txt">{saveLabel}</span>
            </span>
          )}
          {pubRow && (
            <span className="tbe-pub" data-testid="pub-status">
              <Link to={`/map/${encodeURIComponent(pubRow.id)}`} data-tip={`${pubState}: open its page (${pubRow.name})`}>
                <IconGlobe size={13} />
                <span className="tbe-pub-txt">{pubState}</span>
              </Link>
            </span>
          )}
          <BetaTag what="Map editor" />
          {/* Classic mode (editor/classicMode.ts): the two-way switch, always shown with the current side filled, and in
              Classic the badge with what on the map isn't classic */}
          <span className="tbe-classic-seg" role="group" aria-label="Editor mode">
            <button className={classicMode ? 'on' : ''} aria-pressed={classicMode} aria-label="Classic" data-testid="classic-mode" data-tip="Classic: only classic pieces and the simple tools" onClick={() => !classicMode && setClassicMode(true)}>
              C<span className="tbe-classic-rest">lassic</span>
            </button>
            <button className={classicMode ? '' : 'on'} aria-pressed={!classicMode} aria-label="All pieces" data-testid="classic-mode-all" data-tip="All pieces: every piece, tool and setting" onClick={() => classicMode && setClassicMode(false)}>
              {/* (squeezed it says All, and on a narrow phone C | A, so the map's name has room: editor.css) */}
              A<span className="tbe-classic-rest">ll</span><span className="tbe-classic-more"> pieces</span>
            </button>
          </span>
          {classicBad > 0 && (
            <span className="tbe-classic-badge bad" data-testid="classic-badge">
              {`${classicBad} not classic`}
              {editable && <button className="link small" data-testid="strip-classic" onClick={() => void stripClassic()}>Strip to classic</button>}
            </span>
          )}
        </div>
        {/* File, Edit, View, Play, Share, Help (like a docs app); on phones one Menu holds them all */}
        <nav className="tbe-menus" aria-label="Editor menus">
          {MENUS.filter((m) => menuItems(m).length).map((m) => (
            <div key={m} className="tbe-menu-box">
              <button className={`tbe-menu-btn${menu === m ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={menu === m} data-testid={`menu-${m.toLowerCase()}`} data-tip={MENU_TIPS[m]} data-tut={m === 'File' ? 'new' : m === 'Play' ? 'test' : m === 'Share' && shareId ? 'share' : undefined} onClick={() => setMenu(menu === m ? null : m)} onPointerEnter={() => menu && menu !== m && setMenu(m)}>
                {m}
              </button>
              {menu === m && (
                <div className="nav-menu tbe-menu" role="menu" onClick={(e) => (e.target as Element).closest('[data-close]') && setMenu(null)}>
                  {menuItems(m)}
                </div>
              )}
            </div>
          ))}
          <div className="tbe-menu-box tbe-menu-all">
            <button className={`tbe-menu-btn${menu === 'All' ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={menu === 'All'} aria-label="Menu" title="Menu: every editor menu in one list" data-testid="menu-all" data-tip="Menu: every editor menu in one list" onClick={(e) => { setAllTop(e.currentTarget.getBoundingClientRect().bottom + 6); setMenu(menu === 'All' ? null : 'All'); }}>
              <I.IMore size={18} />
            </button>
            {menu === 'All' && (
              <div className="nav-menu tbe-menu" role="menu" style={{ top: allTop }} onClick={(e) => (e.target as Element).closest('[data-close]') && setMenu(null)}>
                {MENUS.filter((m) => menuItems(m).length).map((m) => (
                  <Fragment key={m}>
                    <span className="tbe-menu-head">{m}</span>
                    {menuItems(m)}
                  </Fragment>
                ))}
              </div>
            )}
          </div>
        </nav>
        <div className="tbe-actions">
          {editable && (
            <div className="tbe-iconpair">
              <button className="tbe-ibtn" data-tip="Undo: takes back your last change · Ctrl+Z" aria-label="Undo" disabled={!undoStack.current.length && !floating} onClick={undo}><I.IUndo size={18} /></button>
              <button className="tbe-ibtn" data-tip="Redo: puts back the change you just undid · Ctrl+Shift+Z" aria-label="Redo" disabled={!redoStack.current.length} onClick={redo}><I.IRedo size={18} /></button>
              <div className="tbe-menu-box tbe-hist-box">
                <button className={`tbe-ibtn${menu === 'History' ? ' on' : ''}`} data-tip="History: every change this session; pick one to jump back to it" aria-label="History" aria-haspopup="menu" aria-expanded={menu === 'History'} data-testid="history-toggle" onClick={() => setMenu(menu === 'History' ? null : 'History')}><I.IClock size={18} /></button>
                {menu === 'History' && (() => {
                  /* every kept state, oldest first: what each step did, the one you're on, and the ones redo would bring back */
                  const u = undoStack.current, r = redoStack.current;
                  const states = [...u.map((h) => h.def), canon, ...r.slice().reverse().map((h) => h.def)];
                  /* (state i came from the change kept with entry i - 1) */
                  const ats = [...u.map((h) => h.at), ...r.slice().reverse().map((h) => h.at)];
                  const now = u.length;
                  return (
                    <div className="nav-menu tbe-menu tbe-history" role="menu" aria-label="History" data-testid="history">
                      <span className="tbe-menu-head">History</span>
                      {states.length === 1 ? <p className="muted small tbe-history-none">Nothing to undo yet.</p> : (
                        <ol>
                          {states.map((st, i) => (
                            <li key={i} className={i === now ? 'on' : i > now ? 'ahead' : ''}>
                              <button role="menuitem" className="tbe-menu-item" data-tip={i === now ? 'Where the map is now' : i < now ? 'Undo back to this point; Redo brings the later changes back' : 'Redo up to this point'} onClick={() => jumpHistory(i)}>
                                <span>{i === 0 ? (u.length >= 500 ? 'Earlier' : 'Start') : describeChange(states[i - 1], st)}</span>
                                <small>{i === now ? 'Now' : i ? stepAgo(ats[i - 1]) : ''}</small>
                              </button>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
          {collabCode && (
            <div className="tbe-collab" data-testid="collab-bar">
              <span className={`tbe-collab-dot ${collabStatus ?? ''}`} title={collabStatus === 'live' ? 'Editing together' : collabStatus === 'ended' ? 'Session ended' : 'Connecting'} />
              <span className="tbe-people">
                <i style={{ background: '#ffffff' }} title={`You${me ? ` (${me.displayName || me.name})` : ''}`}>{(me?.displayName || me?.name || 'You').slice(0, 1).toUpperCase()}</i>
                {peers.map((p) => <i key={p.id} className={p.role === 'viewer' ? 'viewer' : undefined} style={{ background: p.color }} title={p.role === 'viewer' ? `${p.name}, viewing` : p.name}>{p.name.slice(0, 1).toUpperCase()}</i>)}
              </span>
              {collabRole === 'viewer' && collabStatus !== 'ended' && <span className="pill gray" data-testid="view-only">View only</span>}
              {/* the group playtest: open its panel (join, bring everyone in, push) */}
              {(pt || (collabCode && collabRole !== 'viewer')) && (
                <button className="btn sm tbe-pt-pill" data-testid="pt-pill" data-tip="Playtest: the group game of this draft. Join it, bring everyone in, or send it your latest changes." onClick={() => setModal('playtest')}>
                  {pt && <span className="ph-live"><i aria-hidden /></span>}
                  <span className="tbe-lbl">Playtest</span>
                </button>
              )}
            </div>
          )}
          {/* test play, one click away: click where to start (E; E again for your last spot) */}
          {!isTouch() && <button className={`btn sm tbe-testbtn${pickStart ? ' on' : ''}`} data-tip="Play here: try the map with your own ball, starting where you click · E" data-testid="test-play" onClick={() => (pickStart ? setPickStart(false) : askStart())} onPointerEnter={preRoomRs} onFocus={preRoomRs}><IconPlay size={14} /><span className="tbe-lbl">Test</span></button>}
          {adminEdit ? (
            <>
              {adminEdit.builtin && adminEdit.edited && <button className="btn sm ghost" disabled={busy} onClick={revertAdmin} data-tip="Revert: puts this built-in map back to its original and drops the edits to it">Revert</button>}
              <button className="btn primary sm" disabled={busy} onClick={saveAdmin} data-tip="Save map: admins only; saves over the live map itself"><IconSpark size={15} /><span className="tbe-lbl">Save map</span></button>
            </>
          ) : viewing ? (
            <button className="btn primary sm" data-tip="Remix: makes your own copy of this map to change. It credits the original." onClick={() => remix(def, viewing.id)}><I.IRemix size={16} /><span className="tbe-lbl">Remix</span></button>
          ) : collabDoc && collabRole !== 'owner' ? (
            editable && !!me && <button className="btn primary sm" disabled={busy} data-tip="Save version: keeps this state of the shared map in its history. Only the owner publishes." onClick={() => void saveVersion()}><I.ICheck size={15} /><span className="tbe-lbl">Save version</span></button>
          ) : collabCode && !collabDoc && !ownKeys(collabCode) ? (
            /* someone else's invite link session: only its maker publishes */
            null
          ) : (
            /* offline: dimmed, and a click says why (a disabled button couldn't) */
            <button className={`btn primary sm${online ? '' : ' tbe-needs-net'}`} data-tut="publish" disabled={busy} aria-disabled={!online || undefined} aria-label={ownPublished ? 'Update' : 'Publish'} title={publishTip} data-tip={publishTip} data-testid="publish" onClick={askPublish}><IconSpark size={15} /><span className="tbe-lbl">{ownPublished ? 'Update' : 'Publish'}</span></button>
          )}
        </div>
      </header>
  );
  return (
    <div className={`tbe${viewing ? ' viewing' : ''}${collabCode && collabRole === 'viewer' ? ' look-only' : ''}${panelOff ? ' panel-off' : ''}${playing ? ' playing' : ''}${sheet ? ` sheet-${sheet}` : ''}${palFolded ? ' pal-folded' : ''}`}>
      {/* ---------- top bar: one row; what doesn't fit goes into More (and the map tabs above it) ---------- */}
      {EDITOR_TABS_LIVE ? (
        <div className="tbe-topwrap">
          <MapTabs
            tabs={tabs.map((t) => ({
              tid: t.tid,
              name: t.tid === activeTid ? canon.name || 'Untitled' : t.name,
              dirty: t.tid === activeTid ? !!me && !viewing && !lockedOn && (dirty.current || save.state === 'error' || save.state === 'offline') : !!me && !!tabMem.current.get(t.tid)?.dirty,
              locked: t.tid === activeTid && lockedOn,
              kind: tabKind(t),
            }))}
            active={activeTid}
            recent={() => { const open = new Set(tabs.map((t) => t.k)); return listDocs().filter((r) => !open.has(r.k)); }}
            onSwitch={(tid) => void switchTab(tid)}
            onClose={(tid) => void closeTab(tid)}
            onWindow={(tid) => void openWindow(tid)}
            onNew={tabNew}
            onQuick={() => void newFromDefault()}
            quickWords={defaultWords(newDef, modeWord)}
            onMine={openMine}
            onRecent={tabRecent}
          />
          {headerEl}
        </div>
      ) : headerEl}

      {/* ---------- tool rail (the bottom bar on phones) ---------- */}
      <nav
        className="tbe-rail"
        aria-label="Tools"
      >
        <ToolRail
          tools={classicMode ? TOOLS.filter((t) => CLASSIC_TOOLS.has(t.id)) : TOOLS}
          groups={classicMode ? TOOL_GROUPS.map((g) => ({ ...g, tools: g.tools.filter((t) => CLASSIC_TOOLS.has(t)) })).filter((g) => g.tools.length) : TOOL_GROUPS}
          /* (a piece picked with the Pointer opens its own tool; the Pointer stays lit: one select for everything) */
          tool={ptrDelegate.current && DELEGATE_TOOLS.has(tool) && delegOk(tool) ? 'pointer' : tool}
          editable={editable}
          onTool={(t) => { cancelFloat(); setTool(t as Tool); if (layout === 'phone' && sheet === 'pieces') setSheet(null); }}
          onPieces={layout === 'phone' ? () => setSheet(sheet === 'pieces' ? null : 'pieces') : undefined}
          piecesOn={sheet === 'pieces'}
          onTip={() => {}}
          tips={TOOL_TIPS}
          extras={layout === 'phone' ? [
            { id: 'sym', label: SYM_LABEL[sym], icon: sym === 'mirror' ? <I.IMirror size={18} /> : sym === 'rotate' ? <I.IRotate size={18} /> : <I.INoSym size={18} />, keys: 'M', on: sym !== 'none', run: cycleSym },
            { id: 'grid', label: 'Grid', icon: <I.IGrid size={18} />, keys: 'G', on: grid, run: () => setGrid(!grid) },
            { id: 'keep', label: 'Keep existing', icon: <I.IKeep size={18} />, keys: 'O', on: keep, run: () => setKeep(!keep) },
            { id: 'fit', label: 'Fit to screen', icon: <I.IFit size={18} />, keys: '0', run: fit },
            { id: 'keys', label: 'Shortcuts and gestures', icon: <I.IKeys size={18} />, keys: '?', run: () => setModal('help') },
          ] : []}
        >
          <span className="tbe-rail-sep" />
          <button className={`tbe-tool tbe-rail-opt${sym !== 'none' ? ' on' : ''}`} data-tip={`Symmetry, now ${SYM_LABEL[sym].toLowerCase()}: what you paint is copied to the other side, for fair team maps · M`} aria-label="Symmetry" disabled={!editable} onClick={cycleSym}>
            {sym === 'mirror' ? <I.IMirror size={20} /> : sym === 'rotate' ? <I.IRotate size={20} /> : <I.INoSym size={20} />}
          </button>
          <button className={`tbe-tool tbe-rail-opt${grid ? ' on' : ''}`} data-tip="Grid: the lines between tiles, in the editor only · G" aria-label="Grid" onClick={() => setGrid(!grid)}><I.IGrid size={20} /></button>
          <button className={`tbe-tool tbe-rail-opt${keep ? ' on' : ''}`} data-tip={keep ? 'Keep existing is on: painting only fills empty floor and never replaces what is there · O' : 'Keep existing: painting only fills empty floor and never replaces what is there · O'} aria-label="Keep existing" aria-pressed={keep} data-testid="keep-toggle" disabled={!editable} onClick={() => setKeep(!keep)}><I.IKeep size={20} /></button>
          <span className="tbe-rail-grow" />
          <span className="tbe-rail-opt tbe-rail-sound"><EditorSoundToggle /></span>
          <button className="tbe-tool tbe-rail-opt" data-tip="Keyboard shortcuts: every key the editor uses · ?" aria-label="Keyboard shortcuts" onClick={() => setModal('help')}><I.IKeys size={20} /></button>
        </ToolRail>
      </nav>
      {/* every control's hover explanation, one layer for the editor (editor/editorTips.tsx) */}
      <EditorTips />

      {/* ---------- tiles ---------- */}
      <TileCard store={cardStore.current!} mat={mat} />
      <aside className="tbe-palette" aria-label="Pieces" onPointerLeave={() => setTileCard(null)} onClickCapture={() => { palClickAt.current = performance.now(); }}>
        {/* a tool with its own picker folds the palette to a strip; this opens it again */}
        {palFolded && (
          <button className="tbe-palfold" data-testid="pal-unfold" aria-label="Show pieces" title="Show pieces" onClick={() => setPalOpenFor(tool)}>
            <I.IPanelOn size={18} />
            <span>Pieces</span>
          </button>
        )}
        {/* phones: the palette is a sheet over the map (editor.css) */}
        <div className="tbe-sheet-head">
          <b>Pieces</b>
          <button className="tbe-ibtn" aria-label="Close" onClick={() => setSheet(null)}><I.IClose size={18} /></button>
        </div>
        {/* the brush's card (the piece, or the Eraser's settings) and the paint kinds: they keep the tallest height they
            have had this visit, so switching tools never moves the list under them */}
        <div className="tbe-cardbox" ref={cardBox}><div className="tbe-cardin" ref={cardIn}>
        {tool === 'erase' && editable ? (
          <div key="eraser" className="tbe-current tbe-eraser" data-testid="eraser-panel">
            <span className="tbe-eraser-ico"><I.IEraser size={26} /></span>
            <div>
              <b>Eraser</b>
              <span className="muted small" data-testid="eraser-sub">{eraseFloors ? 'Everything, the floor too · Shift: a box' : eraseMode === 'floor' ? 'Only the floor · Shift: a box · Alt: everything' : 'Leaves the floor · Shift: a box · Alt: floors too'}</span>
              <div className="tbe-insp-seg" role="group" aria-label="Erase" data-testid="eraser-mode">
                {(['pieces', 'floor', 'all'] as const).map((m) => (
                  <button key={m} data-testid={`eraser-mode-${m}`} className={eraseMode === m ? 'on' : ''} aria-pressed={eraseMode === m} data-tip={m === 'pieces' ? 'Pieces: erases pieces, walls and objects, leaving the floor' : m === 'floor' ? 'Floor: erases only bare floor, down to empty space' : 'Everything: the floor too, down to empty space · hold Alt for one stroke'} onClick={() => setEraseMode(m)}>{m === 'pieces' ? 'Pieces' : m === 'floor' ? 'Floor' : 'Everything'}</button>
                ))}
              </div>
              {painterEl(true)}
              <div className="tbe-insp-seg" role="group" aria-label="Brush size">
                {ERASE_SIZES.map((n) => (
                  <button key={n} className={eraser.size === n ? 'on' : ''} aria-pressed={eraser.size === n} data-tip={`Brush ${n}×${n} tiles · [ ]`} onClick={() => setEraser({ ...eraser, size: n })}>{n}</button>
                ))}
              </div>
              <div className="tbe-insp-seg" role="group" aria-label="Brush shape">
                {(['square', 'round'] as const).map((sh) => (
                  <button key={sh} className={eraser.shape === sh ? 'on' : ''} aria-pressed={eraser.shape === sh} data-tip={sh === 'square' ? 'Square: erases the whole brush square' : 'Round: drops the brush\'s corners, so size 3 erases a plus shape'} onClick={() => setEraser({ ...eraser, shape: sh })}>{sh === 'square' ? 'Square' : 'Round'}</button>
                ))}
              </div>
              <span className="muted small">Drawn walls</span>
              <div className="tbe-insp-seg" role="group" aria-label="Drawn walls">
                {(['whole', 'cut'] as const).map((c) => (
                  <button key={c} className={eraser.cad === c ? 'on' : ''} aria-pressed={eraser.cad === c} data-tip={c === 'whole' ? 'Whole: a drawn wall the brush touches is deleted whole' : 'Cut out: cuts the brush\'s path out of drawn walls; they stay editable shapes'} onClick={() => setEraser({ ...eraser, cad: c })}>{c === 'whole' ? 'Whole' : 'Cut out'}</button>
                ))}
              </div>
            </div>
          </div>
        ) : (
        <div key="brush" className="tbe-current">
          {wallBrush?.k === 'shape' ? <ShapeIcon id={wallBrush.id} rot={wallBrush.rot} size={40} /> : <TileIcon ch={tile} big mat={takesMat(tile) && mat !== 'plain' ? mat : undefined} />}
          <div>
            <b title={LEGEND[tile]?.name}>{wallBrush?.k === 'shape' ? PIECES[wallBrush.id]?.name : wallBrush?.k === 'style' ? 'Wall style' : FAMILY_OF[tile] ? FAMILY_OF[tile].name : shortName(tile)}</b>
            {wallBrush?.k === 'shape'
              ? <span className="muted small"><kbd>R</kbd> to turn · right-click erases</span>
              : <span className="muted small"><kbd>[</kbd> <kbd>]</kbd> to cycle · right-click erases</span>}
            {editable && <button className="tbe-eraser-link" data-testid="eraser-entry" data-tip="Eraser: clears what is under it and leaves the floor: tiles, pieces, drawn walls, objects. Hold Alt to erase floors too · Q" onClick={() => setTool('erase')}><I.IEraser size={13} />Eraser <kbd>Q</kbd></button>}
          </div>
          {/* the piece's choices, set before painting: which way or whose (a family's members, palette.ts), and the
              material of walls, corners and curved pieces */}
          {editable && !wallBrush && FAMILY_OF[tile] && FAMILY_OF[tile].id !== 'wall' && (
            <div className="tbe-card-opt" data-testid="card-variant">
              <span className="muted small">{FAMILY_OF[tile].opt}</span>
              <div className="tbe-insp-seg" role="group" aria-label={FAMILY_OF[tile].opt}>
                {FAMILY_OF[tile].members.map(([c, label]) => (
                  <button key={c} className={tile === c ? 'on' : ''} aria-pressed={tile === c} data-variant={c} data-tip={`${LEGEND[c]?.name}${turnsWithR(c) ? ' · R turns it' : ' · R switches it'}`} onClick={() => setTile(c)}>{label}</button>
                ))}
              </div>
            </div>
          )}
          {editable && !def.classic && !classicMode && (wallBrush?.k === 'shape' || (!wallBrush && (tile === '#' || takesMat(tile)))) && (
            <div className="tbe-card-opt tbe-mats" data-testid="card-material">
              <span className="muted small">Material</span>
              <div className="tbe-insp-seg" role="group" aria-label="Wall material">
                {(['plain', ...WALL_MATS] as const).map((mm) => (
                  <button key={mm} className={mat === mm ? 'on' : ''} aria-pressed={mat === mm} data-mat={mm} data-tip={`${mm === 'plain' ? 'Walls as painted' : `Walls and corners you paint are ${mm === 'slick' ? 'slick sticky' : mm}`}. Shift+Alt-click a wall to change it in place`} onClick={() => setMat(mm)}>
                    {mm === 'plain' ? 'Plain' : mm === 'slick' ? 'Slick' : mm[0].toUpperCase() + mm.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        )}
        {editable && tool !== 'erase' && painterEl(false)}
        </div></div>
        {/* the pieces used last, one click away (no search or scrolling for the next wall, flag or boost); hidden but
            keeping its room with the Eraser, so the list under it never jumps when you switch tools */}
        {editable && recentHere.length > 1 && (
          <div className={`tbe-recent${tool === 'erase' ? ' off' : ''}`} role="group" aria-label="Recent pieces" aria-hidden={tool === 'erase' || undefined} data-testid="recent-pieces">
            {recentHere.map((ch) => (
              <button key={ch} className={`tbe-recent-tile${tile === ch && !wallBrush && tool !== 'erase' ? ' on' : ''}`} aria-label={LEGEND[ch]?.name} data-tip={LEGEND[ch]?.tip ? `${shortName(ch)}: ${LEGEND[ch].tip}` : shortName(ch)} onClick={() => { setTile(ch); setWallBrush(null); if (NO_BRUSH.has(tool)) setTool('paint'); }}>
                <TileIcon ch={ch} />
              </button>
            ))}
          </div>
        )}
        {/* a search across every section, then the sections (a dropdown beside it; tabs on phones) */}
        <div className="tbe-palbar">
        <label className="tbe-palsearch-box" data-tip={`Search pieces: find any piece by name or what it does, e.g. ice or teleport · ${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl+F'}`}>
          <ISearch />
          <input
            ref={palSearchRef} className="tbe-palsearch" type="search" value={palQuery} placeholder={layout === 'mid' || (layout === 'wide' && innerWidth <= 1100) ? 'Search' : 'Search pieces'} aria-label="Search pieces" data-tut="pal-search" data-testid="pal-search"
            onChange={(e) => setPalQuery(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { setPalQuery(''); e.currentTarget.blur(); } }}
          />
          {!palQuery && <kbd className="tbe-palsearch-key">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl F'}</kbd>}
        </label>
        <div className="tbe-paltabs" role="tablist" aria-label="Sections">
          {PAL_TABS_ED.map((g) => (
            <button key={g} role="tab" aria-selected={palTab === g && !palQuery} className={palTab === g && !palQuery ? 'on' : ''} data-pal-tab={g} data-tip={PAL_TAB_TIPS_ED[g] ?? g} onClick={() => { setPalTab(g); setPalQuery(''); }}>
              {g}
            </button>
          ))}
        </div>
        <select className="tbe-palselect" aria-label="Section" data-tip="Section: show one kind of piece, or all of them" value={palQuery ? 'All' : palTab} onChange={(e) => { setPalTab(e.target.value); setPalQuery(''); }}>
          {PAL_TABS_ED.map((g) => <option key={g} value={g}>{g === 'All' ? 'All' : PAL_SECTIONS.find((x) => x.id === g)?.name ?? g}</option>)}
        </select>
        </div>
        {/* the picked tile's free version (objectTool.tsx): placed anywhere, at any angle */}
        {editable && OBJ_OF_TILE[tile] && (
          <button className="btn sm tbe-placefree" data-tip={`${OBJ[OBJ_OF_TILE[tile]].name}, off the grid: anywhere, any angle (J)`} onClick={() => {
            const k = OBJ_OF_TILE[tile], a = TILE_ANGLE[tile];
            setTool('obj');
            withTool('obj', () => {
              const ot = objTool.current!;
              if (a !== undefined) ot.angles[k] = a;
              ot.arm(k);
            });
          }}>Place free {OBJ[OBJ_OF_TILE[tile]].name.toLowerCase()}</button>
        )}
        <div className="tbe-palette-list" ref={palListRef} onScroll={() => { if (performance.now() - cardAt.current > 250) setTileCard(null); }}>
          {palTab === 'Decor' && !palQuery && (DecM ? <DecM.DecorPalette tool={decorTool.current} def={def} onPick={(id) => { setTool('decor'); withTool('decor', () => decorTool.current!.arm(id)); }} /> : <p className="muted small">Loading props…</p>)}
          {palEmpty && !(palTab === 'Decor' && !palQuery) && <p className="muted small tbe-palnone">Nothing matches “{palQuery.trim()}”.</p>}
          {palSections.map((sec) => {
            const walls = sec.walls && wallsMatch;
            const extras = editable && (sec.moving.length > 0 || sec.cts.length > 0 || sec.band || sec.objs.length > 0 || sec.sign || sec.marks.length > 0 || sec.race);
            if (!sec.tiles.length && !walls && !extras) return null;
            return (
              <section key={sec.id} className="tbe-palsec" data-sec={sec.id}>
                <h3>{sec.name}</h3>
                {sec.tiles.length > 0 && (
                  <div className="tbe-tiles">
                    {/* a family (corners, one-way walls, flags...) once: the member last used, or the one a search found; a
                        click on it again steps to the next member, except on a search result, which is picked as found */}
                    {foldFamilies(sec.tiles, (f, ch) => (palQuery.trim() ? ch : FAMILY_OF[tile] === f ? tile : famLast.current[f.id] ?? ch)).map(({ ch, fam }) => (
                      <button
                        key={fam?.id ?? ch}
                        className={`tbe-tile${(fam ? FAMILY_OF[tile] === fam : tile === ch) && !wallBrush && tool !== 'erase' ? ' on' : ''}`}
                        data-tut={`tile-${fam ? fam.members[0][0] : ch}`}
                        data-fam={fam?.id}
                        aria-label={fam ? fam.name : sec.walls && mat !== 'plain' && takesMat(ch) ? `${LEGEND[ch].name}, ${mat === 'slick' ? 'slick sticky' : mat}` : LEGEND[ch].name}
                        aria-description={LEGEND[ch].tip}
                        onPointerEnter={(e) => { if (e.pointerType === 'mouse') showTileCard(ch, e.currentTarget); }}
                        onPointerLeave={(e) => { if (e.pointerType === 'mouse') setTileCard(null); }}
                        onPointerDown={(e) => {
                          if (e.pointerType === 'mouse') return;
                          const el = e.currentTarget;
                          clearTimeout(pressTimer.current);
                          pressTimer.current = window.setTimeout(() => showTileCard(ch, el), 450);
                        }}
                        onPointerUp={() => clearTimeout(pressTimer.current)}
                        onPointerCancel={() => clearTimeout(pressTimer.current)}
                        onContextMenu={(e) => e.preventDefault()}
                        onClick={() => { setTile(fam && !palQuery.trim() && FAMILY_OF[tile] === fam && !wallBrush && !NO_BRUSH.has(tool) ? memberStep(tile, 1, true) : ch); setWallBrush(null); if (NO_BRUSH.has(tool)) setTool(painterRef.current.kind); pickedFromSheet(); }}
                      >
                        {/* (a material picked above: the wall and corners show it, as they'll paint) */}
                        <TileIcon ch={ch} mat={sec.walls && mat !== 'plain' && (takesMat(ch) || ch === '#') ? mat : undefined} />
                        <span>{fam && !palQuery.trim() ? fam.name : shortName(ch)}</span>
                        {/* (the tutorial points at members by their own tile: they all point here) */}
                        {fam?.members.slice(1).map(([c]) => <i key={c} className="tbe-tut-alias" data-tut={`tile-${c}`} aria-hidden />)}
                      </button>
                    ))}
                  </div>
                )}
                {/* curved pieces, Draw wall and wall styles (wallTools.tsx) */}
                {walls && (
                  <WallPaletteM
                    brush={wallBrush}
                    setBrush={wpSetBrush}
                    drawing={tool === 'draw'}
                    onDraw={wpDraw}
                    filter={palQuery}
                    onPreset={vf.solo && vf.palette && vf.solo !== 'shapes' ? undefined : wpPreset}
                  />
                )}
                {/* the Moving pieces (the hazards pack): the Track tool and two free objects */}
                {editable && sec.moving.length > 0 && (
                  <div className="tbe-group" data-testid="pal-moving">
                    <h4>Moving</h4>
                    <div className="tbe-tiles">
                      {sec.moving.map((m) => {
                        const on = m.id === 'track' ? tool === 'track' : tool === 'obj' && objTool.current?.kind === m.id;
                        return (
                          <button
                            key={m.id} className={`tbe-tile${on ? ' on' : ''}`} aria-label={m.name} aria-description={m.tip} title={m.tip} data-moving={m.id}
                            onClick={() => {
                              pickedFromSheet();
                              if (m.id === 'track') return setTool('track');
                              setTool('obj');
                              withTool('obj', () => objTool.current!.arm(m.id));
                            }}
                          >
                            <MovingIcon id={m.id} />
                            <span>{m.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {/* contraptions (editor/contraptionTool.tsx): each arms the Contraptions tool */}
                {editable && (sec.marks.length > 0 || sec.race) && (
                  <div className="tbe-tiles" data-testid="pal-mode">
                    {sec.race && (
                      <button className={`tbe-tile${tool === 'race' ? ' on' : ''}`} aria-label="Race course" title="Lay the start and finish line, then the checkpoints (Z)." data-pal-race onClick={() => { setTool('race'); pickedFromSheet(); }}>
                        <IRace size={26} />
                        <span>Race course</span>
                      </button>
                    )}
                    {sec.marks.map((k) => (
                      <button
                        key={k} className={`tbe-tile${tool === 'mark' && markTool.current?.kind === k ? ' on' : ''}`} aria-label={MARKS[k].name} aria-description={MARKS[k].tip} title={MARKS[k].tip} data-mark-pal={k}
                        onClick={() => { setTool('mark'); markTool.current!.arm(k); pickedFromSheet(); }}
                      >
                        <MarkIcon k={k} size={26} />
                        <span>{MARKS[k].name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {editable && (sec.cts.length > 0 || sec.band) && (
                  <div className="tbe-tiles" data-testid="pal-contraptions">
                    {sec.cts.map((m) => (
                      <button
                        key={m.id} className={`tbe-tile${tool === 'ct' && ctTool.current?.kind === m.id ? ' on' : ''}`} aria-label={m.name} aria-description={m.tip} title={m.tip} data-ct-pal={m.id}
                        onClick={() => { setTool('ct'); withTool('ct', () => ctTool.current!.arm(m.id)); pickedFromSheet(); }}
                      >
                        <CtIcon kind={m.id} size={26} />
                        <span>{m.name}</span>
                      </button>
                    ))}
                    {sec.band && (
                      <button
                        className={`tbe-tile${tool === 'obj' && objTool.current?.kind === 'band' ? ' on' : ''}`} aria-label={OBJ.band.name} aria-description={OBJ.band.tip} title={OBJ.band.tip} data-pal-band
                        onClick={() => { setTool('obj'); withTool('obj', () => objTool.current!.arm('band')); pickedFromSheet(); }}
                      >
                        <BandPalIcon />
                        <span>{OBJ.band.name}</span>
                      </button>
                    )}
                  </div>
                )}
                {/* free objects (editor/objectTool.tsx): anywhere, at any angle; and the Sign tool */}
                {editable && (sec.objs.length > 0 || sec.sign) && (
                  <div className="tbe-tiles" data-testid="pal-objects">
                    {sec.sign && (
                      <button className={`tbe-tile${tool === 'sign' ? ' on' : ''}`} aria-label="Sign" aria-description={TOOLS.find((t) => t.id === 'sign')!.hint} title={TOOLS.find((t) => t.id === 'sign')!.hint} data-pal-sign onClick={() => { setTool('sign'); pickedFromSheet(); }}>
                        <span className="tbe-pal-ico"><I.ISign size={18} /></span>
                        <span>Sign</span>
                      </button>
                    )}
                    {sec.objs.map((k) => (
                      <button
                        key={k} className={`tbe-tile${tool === 'obj' && objTool.current?.kind === k ? ' on' : ''}`} aria-label={`Free ${OBJ[k].name.toLowerCase()}`} aria-description={OBJ[k].tip} title={OBJ[k].tip} data-pal-obj={k}
                        onClick={() => { setTool('obj'); withTool('obj', () => objTool.current!.arm(k)); pickedFromSheet(); }}
                      >
                        <KindIcon kind={k} />
                        <span>{OBJ[k].name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </aside>
      {/* phones: a tap beside an open sheet closes it */}
      {layout === 'phone' && sheet && <div className="tbe-sheet-back" onPointerDown={() => setSheet(null)} />}

      {/* ---------- canvas ---------- */}
      <main className="tbe-stage">
        {EDITOR_TABS_LIVE && lockedOn && (
          <div className="tbe-lockbar" role="status" data-testid="doc-locked">
            <span><b>Open in another tab.</b> It only shows here, with that tab's edits.</span>
            <button className="btn sm primary" data-testid="edit-here" onClick={() => takeOver(false)}>Edit here</button>
          </div>
        )}
        {linkInfo && (
          <LinkBar
            info={linkInfo}
            busy={busy}
            touch={isTouch()}
            pt={!!pt && collabRole === 'viewer'}
            onPlay={() => playHere('spawn')}
            onTest={() => void testMap()}
            onJoinPt={() => setModal('playtest')}
          />
        )}
        {viewing && (
          <div className="tbe-banner">
            <IconEye size={16} />
            <span>You're viewing <b>{def.name}</b>. Remix it to make your own copy with credit to {def.author || 'its maker'}.</span>
          </div>
        )}
        {fmBar && fmBar.key === docKeyS && !viewing && (
          <div className="tbe-fmbar" role="status" data-testid="fm-bar">
            <span><b>{fmBar.name}</b>{fmBar.author ? <> by <b>{fmBar.author}</b></> : null}, from <a href={fmBar.url} target="_blank" rel="noopener noreferrer">Fortunate Maps</a></span>
            <button className="btn sm primary" disabled={busy} onClick={() => void testMap()} data-testid="fm-test" data-tip="Test with bots: a private game of this map with bots, in the real game"><IconPlay size={14} />Test with bots</button>
            {!isTouch() && <button className="btn sm" disabled={busy} onClick={() => playHere('spawn')} onPointerEnter={preRoomRs} onFocus={preRoomRs} data-tip="Play here: try it with your own ball, right in the editor, from your team's spawn">Play here</button>}
            <button className="tbe-fmbar-x" aria-label="Close" data-tip="Close" onClick={() => setFmBar(null)}>×</button>
          </div>
        )}
        <div
          className="tbe-canvas-wrap"
          ref={wrapRef}
          onContextMenu={(e) => e.preventDefault()}
          /* an SVG file dropped on the map: into Draw wall's import, read as text (only its shapes are used) */
          onDragOver={(e) => { if (editable && [...e.dataTransfer.items].some((it) => it.kind === 'file')) e.preventDefault(); }}
          onDrop={(e) => {
            const f = e.dataTransfer.files[0];
            if (!f || !editable) return;
            e.preventDefault();
            loadTool('draw').then(() => toolMods.draw!.readSvgFile(f)).then((t) => { setTool('draw'); withTool('draw', () => drawTool.current?.openSheet('svg', t)); }, (err) => setMsg({ text: (err as Error).message, err: true }));
          }}
          data-3d={on3d === 2 ? '' : undefined}
          data-tool={pickStart ? 'start' : floating ? 'float' : tool === 'pointer' && picking ? 'link' : tool}>
          <canvas
            ref={canvasRef}
            className="tbe-canvas"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerLeave={() => !action.current && setHover(null)}
          />
          <div ref={hoverTipRef} className="tbe-hovertip" hidden />
          <Edit3DBar ctl={ed3.current} />
          {(layout !== 'wide' || !switchInBar) && <ViewSwitch ctl={ed3.current} float />}
          {!classicMode && (
            <LayerBar
              layers={layerList(canon)}
              names={['', ...(canon.layers ?? []).map((L) => L.name ?? '')]}
              active={layer}
              editable={editable}
              canAdd={canAddLayer(canon)}
              {...layerActions}
            />
          )}
          {/* the Select tool's filter (editor/selFilter.ts): chips, or one button with a list where the map is narrow */}
          {tool === 'pointer' && editable && on3d !== 2 && (
            <div className={`tbe-selfilter${classicMode ? ' top' : ''}`} role="group" aria-label="Select" data-testid="sel-filter">
              <span className="tbe-selfilter-label">Select:</span>
              <button type="button" className={`tbe-selchip${isAll(selFilter) ? ' on' : ''}`} aria-pressed={isAll(selFilter)} data-testid="sel-chip-all" data-tip={isAll(selFilter) ? 'All: everything is picked up, the floor too. Click to leave the floor out again' : 'All: pick up everything in a box, the floor too'} onClick={() => setSelFilter(isAll(selFilter) ? SEL_DEFAULT : SEL_ALL)}>All</button>
              {SEL_KINDS.map((k) => (
                <button key={k.id} type="button" className={`tbe-selchip${selFilter[k.id] ? ' on' : ''}`} aria-pressed={selFilter[k.id]} data-testid={`sel-chip-${k.id}`} data-tip={k.tip} onClick={() => setSelFilter({ ...selFilter, [k.id]: !selFilter[k.id] })}>{k.name}</button>
              ))}
              <div className="tbe-selfilter-pick">
                <button type="button" className="tbe-selchip on" aria-haspopup="true" aria-expanded={selPickOpen} data-testid="sel-filter-pick" data-tip="What a box, Select all and Select all like this pick up" onClick={() => setSelPickOpen(!selPickOpen)}>{filterText(selFilter).replace(/^./, (c) => c.toUpperCase())} ▾</button>
                {selPickOpen && (
                  <div className="tbe-selfilter-list" role="group" aria-label="Select">
                    <label><input type="checkbox" checked={isAll(selFilter)} onChange={() => setSelFilter(isAll(selFilter) ? SEL_DEFAULT : SEL_ALL)} /> All</label>
                    {SEL_KINDS.map((k) => <label key={k.id}><input type="checkbox" checked={selFilter[k.id]} onChange={() => setSelFilter({ ...selFilter, [k.id]: !selFilter[k.id] })} /> {k.name}</label>)}
                  </div>
                )}
              </div>
            </div>
          )}
          {tool === 'draw' && editable && drawTool.current && CadM && <CadM.CadRail tool={drawTool.current} />}
          {/* panels over the map fold to a tab (editor/panelFold.tsx; Tab: all of them) */}
          {tool === 'draw' && editable && drawTool.current && CadM && !cadDocked && <Foldable id="draw" title="Draw wall"><CadM.CadPanel tool={drawTool.current} def={def} /></Foldable>}
          {!toolDocked && toolPanel && <Foldable id={`tool-${tool}`} title={toolInfo.name}>{toolPanel}</Foldable>}
          {vf.open && (
            <ViewPanel
              view={vf}
              setView={(v) => { setVf(v); buf.current = null; requestDraw(); }}
              drawn={def.drawn ?? []}
              floorName={(canon.layers?.length ?? 0) > 0 ? layerLabel(canon, layer) : undefined}
              rail={tool === 'draw'}
              onShape={(i, key) => { const n = def.drawn?.[i]; if (!n) return; const o = { ...n }; if (o[key]) delete o[key]; else o[key] = 1; const list = def.drawn!.slice(); list[i] = o; commit({ ...def, drawn: list }); }}
              onClose={() => setVf({ ...vf, open: false })}
            />
          )}
          {roundAsk && (
            <div className="tbe-roundask" role="dialog" aria-label="Round corners" onPointerDown={(e) => e.stopPropagation()} data-testid="round-ask">
              <b>Round corners</b>
              <span className="muted small">The picked walls become one shape with round corners.</span>
              <label data-tip="Radius: how round the corners are, in tiles">Radius (tiles) <input type="number" step={0.05} min={0} max={10} value={roundAsk.r} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') roundPicked(); if (e.key === 'Escape') setRoundAsk(null); }} onChange={(e) => setRoundAsk({ ...roundAsk, r: Math.max(0, Number(e.target.value) || 0) })} /></label>
              <input type="range" min={0} max={3} step={0.05} value={roundAsk.r} aria-label="Radius" data-tip="Radius: how round the corners are, in tiles" onChange={(e) => setRoundAsk({ ...roundAsk, r: Number(e.target.value) })} />
              <label className="small" data-tip="Smooth: a squircle, curving gently into the straight sides instead of a quarter circle"><input type="checkbox" checked={roundAsk.smooth} onChange={(e) => setRoundAsk({ ...roundAsk, smooth: e.target.checked })} /> Smooth (squircle)</label>
              <div className="tbe-roundask-row">
                <button className="btn sm" onClick={roundPicked} data-testid="round-go" data-tip="Round: makes the picked walls one drawn shape with these corners">Round</button>
                <button className="btn sm ghost" onClick={() => setRoundAsk(null)} data-tip="Cancel: leaves the walls as they are">Cancel</button>
              </div>
            </div>
          )}
          <canvas ref={miniRef} className="tbe-mini" onPointerDown={onMini} onPointerMove={onMini} onPointerUp={onMini} onPointerCancel={onMini} onLostPointerCapture={onMini} />
          {tplHint && tplHint.tid === activeTid && (
            <div className="tbe-tplhint" data-testid="template-hint">
              <span>{tplHint.text}</span>
              <button type="button" className="tbe-ibtn" aria-label="Dismiss" data-testid="template-hint-close" onClick={() => setTplHint(null)}><IconX size={14} /></button>
            </div>
          )}
          {msg && (
            <div className={`tbe-toast${msg.err ? ' err' : ''}`} onClick={() => setMsg(null)} data-testid="toast">
              {msg.text}
              {msg.link && <> <Link to={msg.link.to} className="tbe-toast-link">{msg.link.label}</Link></>}
              {msg.act && <button className="btn sm tbe-toast-act" data-testid="toast-act" onClick={(e) => { e.stopPropagation(); const run = msg.act!.run; setMsg(null); run(); }}>{msg.act.label}</button>}
            </div>
          )}
          {floating === 'paste' && (
            <div className="tbe-floatbar">
              <button className="btn sm ghost" aria-label="Turn left" onClick={() => turn('ccw')} data-tip="Turn left: a quarter turn anticlockwise · Shift+R"><I.ITurnL size={17} /></button>
              <button className="btn sm ghost" aria-label="Turn right" onClick={() => turn('cw')} data-tip="Turn right: a quarter turn clockwise · R"><I.ITurnR size={17} /></button>
              <button className="btn sm ghost" aria-label="Flip left-right" onClick={() => turn('fx')} data-tip="Flip left to right, like a mirror · H"><I.IFlipH size={17} /></button>
              <button className="btn sm ghost" aria-label="Flip up-down" onClick={() => turn('fy')} data-tip="Flip top to bottom · Y"><I.IFlipV size={17} /></button>
              <button className="btn sm ghost" data-tip="Cancel: drops the floating copy without placing it · Esc" onClick={cancelFloat}>Cancel</button>
            </div>
          )}
          {layout === 'mid' && inspector && <Foldable id="inspector" title="Selection" slot={toolPanel || tool === 'draw' ? 1 : 0}>{inspector}</Foldable>}
          {!floating && sel && editable && tool === 'pointer' && (
            <div className="tbe-floatbar">
              {(() => { const t0 = selSummary(def, selTakes(def, sel).r2, heldNow(def, sel)), fl = t0 === 'Nothing' ? delPreview(def, sel, selFilter, null, airNow()).floor : 0, t = fl ? `${fl} floor tile${fl === 1 ? '' : 's'}` : t0; return <span className="muted small tbe-float-count" data-testid="sel-count" title={t}>{t}</span>; })()}
              <button className="btn sm ghost" onClick={() => copy()} data-tip="Copy: copies the picked area, to paste here or in another map · Ctrl+C">Copy</button>
              <button className="btn sm ghost" onClick={() => copy(true)} data-tip="Cut: copies what the Select filter takes and clears it, leaving the floor · X">Cut</button>
              <button className="btn sm ghost" aria-label="Duplicate" data-testid="float-dup" onClick={duplicateSel} data-tip="Duplicate: places a copy right beside it · Ctrl+D"><IDup /></button>
              <button className="btn sm ghost" aria-label="Save as stamp" onClick={() => { saveAsStamp(ownClip(liftNow(def, sel, false).clip)); openTab('stamps'); }} data-tip="Save as stamp: keeps the picked area in My stamps, to place on any map"><I.IStamp size={17} /></button>
              <button className="btn sm ghost" aria-label="Turn right" onClick={() => turn('cw')} data-tip="Turn right: a quarter turn clockwise · R"><I.ITurnR size={17} /></button>
              <button className="btn sm ghost" aria-label={te('editor.turn.each')} data-testid="sel-turn-each" onClick={() => turnEach('cw')} data-tip={`${te('editor.turn.each')} · Alt+R`}><I.ITurnEach size={17} /></button>
              <button className="btn sm ghost" aria-label="Flip left-right" onClick={() => turn('fx')} data-tip="Flip left to right, like a mirror · H"><I.IFlipH size={17} /></button>
              <button className="btn sm ghost" aria-label="Flip up-down" onClick={() => turn('fy')} data-tip="Flip top to bottom · Y"><I.IFlipV size={17} /></button>
              {(() => {
                const pv = delPreview(def, sel, selFilter, heldNow(def, sel), airNow()), n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
                return (<>
                  <button className="btn sm ghost tbe-float-del" data-testid="sel-delete" disabled={pv.step === 'none'} onClick={erase} data-tip={pv.step === 'floor' ? `Delete floor: ${n(pv.floor, 'floor tile')} to empty space · Delete` : `Delete: removes what the Select filter takes (${filterText(selFilter)})${pv.again ? '. Delete again removes the floor' : ''} · Delete`}><IconTrash size={15} /><span className="tbe-float-del-t"><span className={pv.step === 'floor' ? 'off' : undefined}>Delete</span><span className={pv.step === 'floor' ? undefined : 'off'}>Delete floor</span></span></button>
                  {pv.again && <span className="muted small tbe-float-hint" data-testid="sel-del-hint">Delete again to remove the floor</span>}
                  <button className="btn sm ghost" data-testid="sel-clear" disabled={pv.empty === pv.area && pv.step === 'none'} onClick={clearArea} data-tip="Clear to empty: removes everything in the area, floor and decoration too · Shift+Delete"><span className="tbe-float-clear-t" style={{ minWidth: `${String(w * h).length + 10}ch` }}>Clear {n(pv.area, 'tile')}</span></button>
                  <button className="btn sm ghost" data-testid="sel-fill" disabled={!pv.empty} onClick={fillFloor} data-tip={`Fill floor: ${n(pv.empty, 'empty tile')} to floor`}>Fill floor</button>
                </>);
              })()}
            </div>
          )}
          {!coachDocked && <div className="tbe-coach-float">{tutorial}{quickStart}</div>}
          {ctx && editable && <CtxMenu x={ctx.x} y={ctx.y} title={LEGEND[def.tiles[ctx.p[1]]?.[ctx.p[0]] ?? '#']?.name ?? 'Wall'} items={ctxItems(ctx.p)} onClose={closeCtx} />}
        </div>
        <footer className="tbe-status">
          <HoverPos store={hoverPos.current} def={def} w={w} h={h} />
          {/* the map's size: click to type it (the edges drag too) */}
          <SizeChip w={w} h={h} disabled={!editable} onSet={setSize} />
          {(canon.layers?.length ?? 0) > 0 && (
            <button className="tbe-layer-chip" data-testid="layer-chip" data-tip="Layer you're editing: click to go to the next floor or plane" onClick={() => switchLayer((layer + 1) % (1 + canon.layers!.length))}>
              <IFloor size={14} />{layerLabel(canon, layer)} · {layer + 1} of {1 + canon.layers!.length}
            </button>
          )}
          <span className="tbe-hint" title={hint}>{hint}</span>
          <QualityBadgeM def={checked.canon} quality={quality} detail onMore={qualityMore} onBots={requestBotPlaytest} />
          <MapWeightBadge def={checked.canon} editor />
          <button className={`tbe-check-pill${errors.length ? ' bad' : ''}`} data-tip={errors.length ? 'Problems that stop the map being tested or published. Click to see them in the Check tab.' : 'Nothing stops the map being tested or published. Click for hints in the Check tab.'} onClick={() => openTab('check')}>
            {errors.length ? <><I.IAlert size={14} />{errors.length} {errors.length === 1 ? 'problem' : 'problems'}</> : <><I.ICheck size={14} />Ready to play</>}
          </button>
          {layout === 'wide' && switchInBar && <ViewSwitch ctl={ed3.current} />}
          <ZoomMenu pct={zoomPct} onFit={fit} onZoom={zoomTo} onStep={(f) => zoomAt(f)} />
          <button className="tbe-ibtn tbe-panel-btn" data-tip={panelShown ? 'Hide panel: hides the Map, Stamps, Check and Scripts tabs for a wider map · \\' : 'Show panel: the Map, Stamps, Check and Scripts tabs · \\'} aria-label={panelShown ? 'Hide panel' : 'Show panel'} aria-pressed={panelShown} data-testid="panel-toggle" onClick={togglePanel}>
            {panelShown ? <I.IPanelOn size={18} /> : <I.IPanelOff size={18} />}
          </button>
        </footer>
      </main>
      {layout === 'phone' && inspector}

      {playingHere && <PlayHere def={canon} top={topRef.current} onLeave={() => setPlaying(false)} start={playStart} onTeam={(team) => setPlayStart((s) => ({ ...s, team }))} withGame={playGame} onWithGame={setPlayGame} live={liveHost} />}
      {ptHere && pt && (
        <PlaytestStage
          code={pt.code}
          top={topRef.current}
          runs={collabRole === 'owner' || collabRole === 'editor'}
          behind={ptBehind}
          keep={ptKeep}
          setKeep={setPtKeep}
          busy={ptBusy}
          onBackAll={() => collab.current?.playtestOut()}
          onLeave={() => setPtHere(false)}
          onPush={() => collab.current?.playtestPush(ptKeep)}
          live={liveHost}
          def={canon}
          onLivePush={() => collab.current?.playtestPush(false, true)}
        />
      )}

      {/* ---------- right panel ---------- */}
      <aside className="tbe-panel">
        { }
        <div className={`tbe-tabs${layout === 'wide' ? ' has-tool' : ''}`} role="tablist" aria-label="Side panel" onKeyDown={tabKeys}>
          {layout === 'wide' && (
            <button role="tab" aria-selected={shownTab === 'tool'} tabIndex={shownTab === 'tool' ? 0 : -1} className={`tbe-tab-tool${shownTab === 'tool' ? ' on' : ''}`} data-tut="tab-tool" data-testid="tab-tool" aria-label={`Tool: ${toolInfo.name}`} data-tip={`Tool: ${toolInfo.name}, its options and what you picked`} onClick={() => { setToolTab(true); toolTabAuto.current = false; }}>
              <span className="tbe-tab-ico"><toolInfo.icon size={16} /></span><span className="tbe-tab-name">Tool</span>
              {toolHas && shownTab !== 'tool' && <i className="tbe-tab-dot" aria-hidden />}
            </button>
          )}
          {(['map', 'stamps', 'check', ...(MAP_SCRIPTS_ON ? ['scripts'] : [])] as Tab[]).map((t) => {
            const name = TAB_NAMES[t], Ico = TAB_ICONS[t];
            /* Check says how many: to fix (errors, red) or to look at (hints, yellow) */
            const count = t !== 'check' ? '' : errors.length ? ` · ${errors.length} to fix` : problems.length ? ` · ${problems.length} to look at` : '';
            return (
              <button key={t} role="tab" aria-selected={shownTab === t} tabIndex={shownTab === t ? 0 : -1} className={shownTab === t ? 'on' : ''} data-tut={`tab-${t}`} data-testid={`tab-${t}`} aria-label={`${name}${count}`} data-tip={`${name}${count}: ${PANEL_TAB_TIPS[t]}`} onClick={() => { setTab(t); setToolTab(false); toolTabAuto.current = false; }}>
                <span className="tbe-tab-ico">
                  <Ico size={16} />
                  {t === 'check' && (errors.length ? <em className="bad" aria-hidden>{errors.length}</em> : problems.length ? <em aria-hidden>{problems.length}</em> : null)}
                </span>
                <span className="tbe-tab-name">{name}</span>
              </button>
            );
          })}
        </div>
        <div className={`tbe-panel-body${shownTab === 'tool' ? ' tool' : ''}`}>
          {shownTab === 'tool' && (
            <div className="tbe-toolpane" data-testid="tool-pane">
              {/* Draw wall's properties, a placing tool's panel, then what's picked; a tool without options says what it does */}
              {cadDocked && drawTool.current && CadM && <div className="cad-dock"><CadM.CadPanel tool={drawTool.current} def={def} docked /></div>}
              {toolDocked && <div className="tbe-tooldock" data-testid="tool-dock">{toolPanel}</div>}
              {toolSel && inspector}
              {!toolHas && (
                <p className="tbe-tool-hint" data-testid="tool-hint">
                  <toolInfo.icon size={16} />
                  <span><b>{toolInfo.name}</b>{toolInfo.hint}</span>
                </p>
              )}
            </div>
          )}
          {shownTab === 'map' && (
            <>
              {/* where this map came from: the original keeps its credit, linked */}
              {!viewing && credit && (
                <div className="tbe-credit-box" data-testid="map-credit">
                  {isRemix(def) ? (
                    <>Remix of {creditLink(credit.url) ? <Link to={creditLink(credit.url)!}>{credit.from.replace(/^Remix of /, '')}</Link> : credit.from.replace(/^Remix of /, '')} by <b>{credit.author}</b></>
                  ) : (
                    <>Original by <b>{credit.author}</b> · {credit.url ? <a href={credit.url} target="_blank" rel="noreferrer">{credit.from}</a> : credit.from}</>
                  )}
                </div>
              )}
              {classicMode ? (
                <section className="tbe-sec" data-testid="classic-map-sec">
                  <label data-tip="Mode: the game on this map. Capture the flag: bring their flag home. Neutral flag: take the middle flag to their end zone.">
                    Mode
                    <select value={def.mode} disabled={!editable} data-testid="map-mode" onChange={(e) => commit({ ...def, mode: e.target.value as MapDef['mode'] })}>
                      <option value="ctf">Capture the flag</option>
                      <option value="nf">Neutral flag</option>
                      {def.mode !== 'ctf' && def.mode !== 'nf' && <option value={def.mode}>{MODE_LABEL[def.mode] ?? def.mode}</option>}
                    </select>
                  </label>
                  <details className="tbe-tags-fold" data-testid="tags-fold">
                    <summary data-tip="Tags: words players search and filter maps by. Pick up to 8 and add up to 3 of your own.">Tags <span className="muted">{(def.tags ?? []).length ? (def.tags ?? []).join(', ') : 'none'}</span></summary>
                    <TagPicker def={def} autoFrom={tagsDef} editable={editable} commit={commit} />
                  </details>
                  <p className="muted small">Classic mode: gravity, rules and the rest are in the full editor.</p>
                </section>
              ) : (
              <section className="tbe-sec">
                <label data-tip="Mode: the game on this map. Capture the flag: bring their flag home. Neutral flag: take the middle flag to their end zone. Eggball, Frisbee: get the egg or disc into their zone. Infection: zombies turn who they touch. Light trails: don't hit a trail. Race: cross the lines in order. Hangout: no score. Rally: knock the ball into their goal. Knockout: knock them off the platform.">
                  Mode
                  <select value={def.mode} disabled={!editable} data-testid="map-mode" onChange={(e) => {
                    const mode = e.target.value as MapDef['mode'];
                    commit({ ...def, mode, ...(mode === 'mini' && !def.mini ? { mini: MINI_SHOWN[0]?.id } : {}) });
                    /* a race course left on a map that isn't a race: faded, and one click clears it */
                    if (def.mode === 'race' && mode !== 'race' && def.race?.lines?.length) {
                      setMsg({ text: 'Race course not in play.', act: { label: 'Clear it', run: () => { const n = { ...defRef.current }; delete n.race; commit(n); } } });
                    }
                  }}>
                    <option value="ctf">Capture the flag</option>
                    <option value="nf">Neutral flag</option>
                    <option value="rally">Rally</option>
                    <option value="egg">Eggball</option>
                    {/* (Knockout, shared/knock.ts: its style, Knockout or Sumo, is below) */}
                    {(KNOCK_LIVE || def.mode === 'knock') && <option value="knock">Knockout</option>}
                    {/* the new modes (shared/modes.ts); a race's course lines come from the Race course tool (Z) */}
                    <option value="disc">Frisbee</option>
                    <option value="infect">Infection</option>
                    <option value="trails">Light trails</option>
                    <option value="hang">Hangout</option>
                    <option value="race">Race</option>
                    {/* the mini-games (shared/minis): which one is the Game below */}
                    <option value="mini">Mini-game</option>
                  </select>
                </label>
                {def.mode === 'mini' && (
                  <label data-tip="Game: which mini-game this map plays">
                    Game
                    <select value={def.mini ?? ''} disabled={!editable} data-testid="mini-game-pick" onChange={(e) => commit({ ...def, mini: e.target.value || undefined })}>
                      {!def.mini && <option value="">Pick a game</option>}
                      {MINI_SHOWN.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  </label>
                )}
                <label data-tip="Gravity: off is top-down; on, balls fall and can jump, seen from the side. Light, normal or heavy pull.">
                  Gravity
                  <select value={def.gravity ? String(def.gravity) : '0'} disabled={!editable} onChange={(e) => commit({ ...def, gravity: Number(e.target.value) || undefined })}>
                    <option value="0">Off (top-down)</option>
                    <option value="8">Light</option>
                    <option value="11">Normal</option>
                    <option value="15">Heavy</option>
                    {def.gravity && ![8, 11, 15].includes(def.gravity) ? <option value={String(def.gravity)}>{def.gravity}</option> : null}
                  </select>
                </label>
                {/* gravity maps: rolling (the usual) or Nimble, platformer movement (constants.ts NIMBLE) */}
                {!!def.gravity && (
                  <label data-tip="Movement on gravity maps. Rolling: balls roll and bounce, as usual. Nimble: platformer moves, quick stops, high jumps and short hops. Box: a box that never rolls, with a wall jump.">
                    Movement
                    <select value={def.gravityStyle ?? 'roll'} disabled={!editable} onChange={(e) => commit({ ...def, gravityStyle: e.target.value === 'nimble' ? 'nimble' : e.target.value === 'box' ? 'box' : undefined })}>
                      <option value="roll">Rolling</option>
                      <option value="nimble">Nimble (platformer)</option>
                      {/* Box movement (shared/boxy.ts) */}
                      {(BOXY_LIVE || def.gravityStyle === 'box') && <option value="box">Box (platformer, wall jumps)</option>}
                    </select>
                  </label>
                )}
                {/* wall jump (shared/wallJump.ts): on unless the map switches it off */}
                {!!def.gravity && (
                  <label data-tip="Push into a wall in the air to slide down it, then jump to kick off. Off makes walls plain walls.">
                    Wall jump
                    <select value={def.wallJump === false ? 'off' : 'on'} disabled={!editable} onChange={(e) => commit({ ...def, wallJump: e.target.value === 'off' ? false : undefined })}>
                      <option value="on">On</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                )}
                {/* jumps before landing (MapDef.jumps, server-rs grav-jumps): rolling gravity only */}
                {!!def.gravity && !def.gravityStyle && (
                  <label data-tip="Jumps before landing, the ground jump included. Triple Jump adds one; on 0, only after you leave a ledge.">
                    Jumps
                    <select value={def.jumps === undefined ? '' : String(def.jumps)} disabled={!editable} data-testid="map-jumps" onChange={(e) => commit({ ...def, jumps: e.target.value === '' ? undefined : Number(e.target.value) })}>
                      <option value="">2 (usual)</option>
                      <option value="0">0</option>
                      <option value="1">1</option>
                      <option value="3">3</option>
                      <option value="4">4</option>
                      <option value="5">5</option>
                      <option value="-1">No limit</option>
                    </select>
                  </label>
                )}
                {/* boosts, bombs and powerups back at once (MapDef.padInstant, server-rs pad-instant) */}
                <label data-tip="Boosts, bombs and powerups without their own timer come back at once.">
                  Instant pads
                  <select value={def.padInstant ? 'on' : 'off'} disabled={!editable} data-testid="map-pad-instant" onChange={(e) => commit({ ...def, padInstant: e.target.value === 'on' ? true : undefined })}>
                    <option value="off">Off</option>
                    <option value="on">On</option>
                  </select>
                </label>
                { }
                {(() => {
                  const put = (a: string) => {
                    const decor: DecorSetting = { ...(def.art?.decor ?? {}), a: a === 'mine' ? 'mine' : 'off' };
                    commit({ ...def, art: { ...(def.art ?? { layers: [] }), decor } });
                  };
                  return (
                    <label data-tip="What players see. My props: the props you place with the Decor tool.">
                      Decoration
                      <select value={mapDecorMode(def)} disabled={!editable} data-testid="map-decor-level" onChange={(e) => put(e.target.value)}>
                        <option value="off">Off</option>
                        <option value="mine">My props</option>
                      </select>
                    </label>
                  );
                })()}
                {/* side-view zoom (shared/boxy.ts sideZoom): how far everyone sees on this map */}
                {!!def.gravity && (BOXY_LIVE || def.viewZoom) && (
                  <label data-tip="View: how far everyone sees on this map; farther shows more of it, smaller. Players in custom games can pick their own.">
                    View
                    <select value={String(def.viewZoom ?? 1)} disabled={!editable} onChange={(e) => commit({ ...def, viewZoom: cleanViewZoom(Number(e.target.value)) })}>
                      {[1, 1.25, 1.5, 1.75, 2].map((z) => <option key={z} value={String(z)}>{z === 1 ? 'Normal' : `${z}× farther`}</option>)}
                    </select>
                  </label>
                )}
                {def.tiles.some((r) => r.includes('c')) && (
                  <label data-tip="Checkpoints: Each player unlocks their own. Whole team: one player reaching a checkpoint unlocks it for the whole team.">
                    Checkpoints
                    <select value={def.checkpoints === 'team' ? 'team' : 'player'} disabled={!editable} onChange={(e) => commit({ ...def, checkpoints: e.target.value === 'team' ? 'team' : undefined })}>
                      <option value="player">Each player</option>
                      <option value="team">Whole team</option>
                    </select>
                  </label>
                )}
                {def.tiles.some((r) => r.includes('c')) && (
                  <label data-tip="On respawn: come back at your newest checkpoint, or pick any one you've reached (click it or press its number)">
                    On respawn
                    <select value={def.checkpointPick ? 'pick' : 'newest'} disabled={!editable} onChange={(e) => commit({ ...def, checkpointPick: e.target.value === 'pick' ? true : undefined })}>
                      <option value="newest">Newest checkpoint</option>
                      <option value="pick">Pick a checkpoint</option>
                    </select>
                  </label>
                )}
                {/* tags for search (shared/mapTags.ts) */}
                {/* folded to one line until opened: the full list pushed every other setting below the fold */}
                <details className="tbe-tags-fold" data-testid="tags-fold">
                  <summary data-tip="Tags: words players search and filter maps by. Pick up to 8 and add up to 3 of your own.">Tags <span className="muted">{(def.tags ?? []).length ? (def.tags ?? []).join(', ') : 'none'}</span></summary>
                  <TagPicker def={def} autoFrom={tagsDef} editable={editable} commit={commit} />
                </details>
                {/* bouncy walls' push (MapDef.bouncy), once the map has any */}
                {(def.bouncy !== undefined || Object.values(def.wallMat ?? {}).includes('bouncy') || (def.layers ?? []).some((L) => Object.values(L.wallMat ?? {}).includes('bouncy'))) && (
                  <label data-tip={`Bounce: how hard bouncy walls push back, ${BOUNCY.min} to ${BOUNCY.max} times the speed you hit them at (at most ${BOUNCY.exitMax} tiles a second out). Every bouncy wall on the map.`}>
                    Bounce
                    <DefaultNum value={def.bouncy} placeholder={String(BOUNCY.def)} max={BOUNCY.max} suffix={`×, ${BOUNCY.min} to ${BOUNCY.max}`} disabled={!editable} onSet={(v) => commit({ ...def, bouncy: v === undefined ? undefined : cleanBouncy(v) })} />
                  </label>
                )}
                {/* Classic compatible (MapDef.classic): only classic pieces, so the classic export is whole */}
                <label data-tip="Classic: On keeps the map to what the classic game has, so it exports whole. The pieces list shows classic pieces only and Check flags the rest. Off allows everything.">
                  Classic
                  <select value={def.classic ? 'on' : 'off'} disabled={!editable} data-testid="map-classic" onChange={(e) => {
                    const on = e.target.value === 'on';
                    commit({ ...def, classic: on ? true : undefined });
                    const n = on ? classicIssues(def).length : 0;
                    setMsg({ text: on ? (n ? `Classic on. Check lists what isn't classic.` : 'Classic on: classic pieces only.') : 'Classic off: every piece.' });
                  }}>
                    <option value="off">Off (everything)</option>
                    <option value="on">On (classic pieces only)</option>
                  </select>
                </label>
                {/* hold-time win (shared/holdWin.ts): OFM and keepaway maps; Reach the goal (shared/goal.ts) */}
                {(def.mode === 'nf' || def.mode === 'ctf') && (
                  <label data-tip="Win by: Captures, as usual. Longest hold: the team that held the flag longest wins; or over half also wins at once past half the clock. Reach the goal: touch a Goal piece to beat the map, no flags needed.">
                    Win by
                    <select value={GOAL_ON && def.goal ? 3 : def.holdWin ?? 0} disabled={!editable} data-testid="map-winby" onChange={(e) => { const v = Number(e.target.value); const n: MapDef = { ...def, holdWin: v === 1 || v === 2 ? v : undefined }; if (v === 3) n.goal = def.goal ?? {}; else delete n.goal; commit(n); }}>
                      <option value={0}>Captures</option>
                      <option value={1}>Longest hold</option>
                      <option value={2}>Longest hold, or over half</option>
                      {GOAL_ON && <option value={3}>Reach the goal</option>}
                    </select>
                  </label>
                )}
                {GOAL_ON && def.goal && (def.mode === 'nf' || def.mode === 'ctf') && <GoalSettings def={def} editable={editable} commit={commit} />}
                {/* tethers on this map unless a custom game's host picks otherwise (shared/tether.ts) */}
                <label data-tip="Tethers: Optional: the Tether key ropes you to a teammate. Locked: teammates are roped in pairs. A custom game's host can change it.">
                  Tethers
                  <select value={def.tether ?? 'off'} disabled={!editable} onChange={(e) => commit({ ...def, tether: e.target.value === 'optional' || e.target.value === 'locked' ? e.target.value : undefined })}>
                    <option value="off">Off</option>
                    <option value="optional">Optional (a key ropes you to a teammate)</option>
                    <option value="locked">Locked (teammates roped in pairs)</option>
                  </select>
                </label>
                {/* Jumping (shared/air.ts HOP): Space hops on a top-down map (when no action powerup is held) */}
                {!def.gravity && (
                  <label data-tip="Jumping: on, Space hops you over holes, spikes and low walls when you hold no powerup it would use">
                    Jumping
                    <select value={def.jump ? 'on' : 'off'} disabled={!editable} data-testid="map-jump" onChange={(e) => commit({ ...def, jump: e.target.value === 'on' ? true : undefined })}>
                      <option value="off">Off (Space uses powerups)</option>
                      <option value="on">On (Space hops, powerups first)</option>
                    </select>
                  </label>
                )}
                {/* Knockout's style (shared/knock.ts): Knockout, or Sumo (one ring, Heavy only, best of 5) */}
                {def.mode === 'knock' && (
                  <label data-tip="Style: Knockout: knock them off the edge with Heavy, rope and arrows. Sumo: one ring, Heavy only, best of 5.">
                    Style
                    <select value={def.sumo ? 'sumo' : 'knock'} disabled={!editable} data-testid="map-knock-style" onChange={(e) => commit({ ...def, sumo: e.target.value === 'sumo' ? true : undefined })}>
                      <option value="knock">Knockout (heavy, rope, arrows)</option>
                      <option value="sumo">Sumo (heavy only, best of 5)</option>
                    </select>
                  </label>
                )}
                {/* Boost (shared/boost.ts): a meter spent to speed up, pads refill it (Mode pieces) */}
                {!def.gravity && BOOST_LIVE && (
                  <label data-tip="Boost: on, Shift spends a meter to go past top speed; boost pads (Mode pieces) refill it">
                    Boost
                    <select value={def.boost ? 'on' : 'off'} disabled={!editable} data-testid="map-boost" onChange={(e) => commit({ ...def, boost: e.target.value === 'on' ? true : undefined })}>
                      <option value="off">Off</option>
                      <option value="on">On (Shift boosts, pads refill)</option>
                    </select>
                  </label>
                )}
                {/* team sling on this map unless a custom game's host picks otherwise (shared/teamMech.ts) */}
                <label data-tip="Team sling: on, the Sling key launches the teammate you're touching. A custom game's host can change it.">
                  Team sling
                  <select value={def.sling ? 'on' : 'off'} disabled={!editable} onChange={(e) => commit({ ...def, sling: e.target.value === 'on' ? true : undefined })}>
                    <option value="off">Off</option>
                    <option value="on">On (a key launches the teammate you touch)</option>
                  </select>
                </label>
                {/* abilities on this map unless a custom game's host picks otherwise (shared/abilities.ts) */}
                <AbilitiesSetting def={def} editable={editable} commit={commit} />
                {/* mini games (shared/ballRules.ts): races, obstacle courses, parkour. Custom games only: Quick Play never plays these maps */}
                <label data-tip="Ball collisions: whether balls bump each other. Off: everyone passes through; or only teammates, or only enemies. Such maps are for custom games only.">
                  Ball collisions
                  <select value={def.collisions ?? 'on'} disabled={!editable} onChange={(e) => commit({ ...def, collisions: e.target.value === 'off' || e.target.value === 'team' || e.target.value === 'enemy' ? e.target.value : undefined })}>
                    <option value="on">On</option>
                    <option value="off">Off (balls pass through each other)</option>
                    <option value="team">Teammates pass through</option>
                    <option value="enemy">Enemies pass through</option>
                  </select>
                </label>
                <label data-tip="Tagging: off, touching an enemy never pops anyone, for mini-games. Such maps are for custom games only.">
                  Tagging
                  <select value={def.tagging === false ? 'off' : 'on'} disabled={!editable} onChange={(e) => commit({ ...def, tagging: e.target.value === 'off' ? false : undefined })}>
                    <option value="on">On</option>
                    <option value="off">Off (touching an enemy pops nobody)</option>
                  </select>
                </label>
                {/* Stomp (server-rs stomp.rs): gravity maps only, unless a custom game's host picks otherwise */}
                {!!def.gravity && (
                  <label data-tip={te('editor.stomp.tip')}>
                    {te('editor.stomp.label')}
                    <select data-testid="map-stomp" value={def.stomp === 1 ? 'pop' : def.stomp === 2 ? 'bounce' : 'off'} disabled={!editable} onChange={(e) => commit({ ...def, stomp: e.target.value === 'pop' ? 1 : e.target.value === 'bounce' ? 2 : undefined })}>
                      <option value="off">{te('editor.stomp.off')}</option>
                      <option value="pop">{te('editor.stomp.pop')}</option>
                      <option value="bounce">{te('editor.stomp.bounce')}</option>
                    </select>
                  </label>
                )}
                {(def.collisions || def.tagging === false) && <p className="muted small">Mini-game map: private games only, never public ones.</p>}
                {/* mystery powerups on this map unless a custom game's host picks otherwise (shared/puMystery.ts); Quick Play always shows them */}
                <label data-tip="Powerups: Shown, or Mystery: every orb is a ? until someone grabs it. A custom game's host can change it; public games always show them.">
                  Powerups
                  <select value={def.puMystery ? 'mystery' : 'shown'} disabled={!editable} onChange={(e) => commit({ ...def, puMystery: e.target.value === 'mystery' ? true : undefined })}>
                    <option value="shown">Shown</option>
                    <option value="mystery">Mystery (a ? until someone grabs it)</option>
                  </select>
                </label>
                {/* the powerups this map's orbs may give (shared/mapPowerups.ts) */}
                {MAP_PU_ON && <MapPowerupsSetting def={def} editable={editable} commit={commit} />}
                {/* an orb nobody takes changes after the respawn time (MapDef.puReroll; missing = off) */}
                <label className="tbe-switch-row" data-testid="pu-reroll" data-tip="Unclaimed powerups change: an orb nobody takes turns into another powerup after the respawn time, so players can skip ones they don't want">
                  <span className="tbe-switch-line">
                    <input type="checkbox" checked={def.puReroll === true} disabled={!editable} onChange={(e) => { const n = { ...def }; if (e.target.checked) n.puReroll = true; else delete n.puReroll; commit(n); }} />
                    Unclaimed powerups change
                  </span>
                  <span className="muted small">An orb nobody takes turns into another powerup after the respawn time</span>
                </label>
                {/* the 2D minimap (shared/minimap.ts): the mode's own unless set; a custom game's host and each player can still pick */}
                {minimap2dLive() && (
                  <label data-tip="Minimap: the small map of the whole arena on screen. Mode default is on in Race and Reach the goal. Hosts and players can still pick.">
                    Minimap
                    <select value={def.minimap === true ? 'on' : def.minimap === false ? 'off' : 'auto'} disabled={!editable} data-testid="map-minimap" onChange={(e) => { const n = { ...def }; if (e.target.value === 'auto') delete n.minimap; else n.minimap = e.target.value === 'on'; commit(n); }}>
                      <option value="auto">{minimapByMode(def) ? 'Mode default (on)' : 'Mode default (off)'}</option>
                      <option value="on">On</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                )}
                {/* chat bubbles over balls (shared/chatBubbles.ts): the mode's own (on in Hangout) unless set; a custom game's host can still pick */}
                <label data-tip="Chat bubbles: chat lines show over the ball that said them. Mode default is on in Hangout. Hosts can still pick.">
                  Chat bubbles
                  <select value={def.chatBubbles === true ? 'on' : def.chatBubbles === false ? 'off' : 'auto'} disabled={!editable} data-testid="map-chat-bubbles" onChange={(e) => { const n = { ...def }; if (e.target.value === 'auto') delete n.chatBubbles; else n.chatBubbles = e.target.value === 'on'; commit(n); }}>
                    <option value="auto">{chatBubblesByMode(def) ? 'Mode default (on)' : 'Mode default (off)'}</option>
                    <option value="on">On</option>
                    <option value="off">Off</option>
                  </select>
                </label>
                <label data-tip="Description: a few words on what makes the map fun, shown with it, up to 280 letters">
                  Description
                  <textarea rows={3} maxLength={280} disabled={!editable} value={def.description ?? ''} placeholder={editable ? 'What makes this map fun?' : 'No description.'} onChange={(e) => commit({ ...def, description: e.target.value }, 'desc')} onBlur={() => (groupRef.current = null)} />
                </label>
                {/* kept with the next saved version (map page, Versions) */}
                {(adminEdit || ownPublished) && !viewing && !collabCode && (
                  <label data-tip="Update note: what changed, kept with this version in the map's version history">
                    Update note
                    <input value={saveNote} onChange={(e) => setSaveNote(e.target.value)} placeholder="What changed (optional)" maxLength={80} />
                  </label>
                )}
              </section>
              )}
              {/* the map's own custom-game settings (shared/mapGame.ts), with the lobby's own controls (ui/gameSettings.tsx):
                  a custom game on this map starts with them, as do Play here and group playtests */}
              {!classicMode && (
              <section className="tbe-sec tbe-game" data-testid="map-game">
                <div className="tbe-game-head">
                  <h3>Game settings</h3>
                  {mapGameCount(def.game, def) > 0 && <span className="adv-count" data-testid="map-game-count">{mapGameCount(def.game, def)} changed</span>}
                  {editable && def.game && <button className="link small" data-testid="map-game-reset" data-tip="Reset: puts this map's game settings back to the defaults" onClick={() => { const n = { ...def }; delete n.game; commit(n); }}>Reset</button>}
                </div>
                <GameSettingsFields
                  s={mapGameSettings(def.game, def)}
                  queue={def.gravity ? 'gravity' : def.mode}
                  def={def}
                  isHost={editable}
                  set={(patch) => commit({ ...def, game: cleanMapGame({ ...mapGameSettings(def.game, def), ...patch }, def) })}
                />
                <AdvancedRules rules={def.game?.rules} isHost={editable} note="Saved with the map. Custom games on it start with these." onChange={(rules) => commit({ ...def, game: cleanMapGame({ ...mapGameSettings(def.game), rules }) })} />
                {/* Timed runs (shared/runs.ts): records, boards and ghosts on the published map */}
                <TimedRunsField def={def} editable={editable} onChange={(timedRuns) => { const n = { ...def }; if (timedRuns) n.timedRuns = timedRuns; else delete n.timedRuns; commit(n); }} />
                {!isTouch() && <button className="btn sm" data-testid="map-game-test" data-tip="Test with these settings: play here from the spawn with this map's game settings" onClick={() => { setPlayGame(true); playHere('spawn'); }}><IconPlay size={13} />Test with these settings</button>}
                <p className="muted small">Private games on this map start with these. Public games never use them.</p>
              </section>
              )}
              {/* every publish and update of this map (mapVersions.ts): Load one here, or Restore it live */}
              {(adminEdit || ownPublished) && !viewing && !collabCode && (
                <section className="tbe-sec">
                  <MapVersions
                    key={verKey}
                    def={def}
                    onLoad={(m) => {
                      commit({ ...m, id: def.id });
                      setMsg({ text: 'Loaded that version. Update to make it live.' });
                    }}
                    onRestored={(m) => {
                      commit({ ...m, id: def.id });
                      setVerKey((k) => k + 1);
                      setMsg({ text: 'Restored. Players get it in their next game.' });
                    }}
                  />
                </section>
              )}
              { }
              {(/[pxrb%]/.test(def.tiles.join(''))) && (
                <section className="tbe-sec tbe-defaults" data-testid="map-defaults">
                  <h3>Every piece</h3>
                  {def.tiles.some((r) => r.includes('p')) && (
                    <label data-tip="Portal rest: seconds a portal waits after use before it works again, for every portal without its own">Portal rest<DefaultNum value={def.portalRestAll} placeholder={String(TIMING.portalCooldown / TICK_RATE)} max={600} suffix="s" disabled={!editable} onSet={(v) => commit({ ...def, portalRestAll: v })} /></label>
                  )}
                  {def.tiles.some((r) => r.includes('x')) && (
                    <label data-tip="Buttons stay pressed: seconds a button stays down after the last ball leaves it, for every button without its own">Buttons stay pressed<DefaultNum value={def.buttonHoldAll} placeholder="0" max={600} suffix="s" disabled={!editable} onSet={(v) => commit({ ...def, buttonHoldAll: v })} /></label>
                  )}
                  {def.tiles.some((r) => /[rb]/.test(r)) && (
                    <>
                      <label data-tip="Spawn radius: how far from a spawn tile a ball can appear (0: on the tile), for every spawn without its own">Spawn radius<DefaultNum value={def.spawnAll?.r} placeholder={String(PHYS.spawnSpread)} max={30} suffix="tiles" disabled={!editable} onSet={(v) => commit({ ...def, spawnAll: { ...(def.spawnAll ?? {}), r: v } })} /></label>
                      <label data-tip="Spawn weight: how often a spawn tile is picked against the team's others (1: as often), for every spawn without its own">Spawn weight<DefaultNum value={def.spawnAll?.w} placeholder="1" max={100} disabled={!editable} onSet={(v) => commit({ ...def, spawnAll: { ...(def.spawnAll ?? {}), w: v } })} /></label>
                    </>
                  )}
                  {def.tiles.some((r) => r.includes('%')) && (
                    <div className="tbe-defaults-pu" data-tip="Powerups give: which powerups every orb may give, unless an orb has its own picks">
                      <span>Powerups give</span>
                      <PuPick value={def.puPickAll} disabled={!editable} gravity={!!def.gravity} onSet={(v) => commit({ ...def, puPickAll: v })} />
                    </div>
                  )}
                  <p className="muted small">Select a piece to give it its own.</p>
                </section>
              )}
              <section className="tbe-sec">
                <h3>Size</h3>
                <div className="tbe-size">
                  <label data-tip="Width: the map's width in tiles. Shrinking cuts tiles off the right.">Width<SizeInput value={w} disabled={!editable} onSet={(v) => setSize(v, h)} /></label>
                  <span className="muted">×</span>
                  <label data-tip="Height: the map's height in tiles. Shrinking cuts tiles off the bottom.">Height<SizeInput value={h} disabled={!editable} onSet={(v) => setSize(w, v)} /></label>
                </div>
                <p className="muted small tbe-size-lim" data-testid="size-limits">{MAP_SIDE_MIN} to {MAP_SIDE_MAX} tiles a side</p>
                {editable && (
                  <div className="tbe-grow">
                    {(['top', 'left', 'right', 'bottom'] as const).map((side) => (
                      <div key={side} className={`tbe-grow-${side}`}>
                        <button className="tbe-mini-btn" aria-label={`Remove a ${side === 'top' || side === 'bottom' ? 'row' : 'column'} on the ${side}`} data-tip={`Remove a ${side === 'top' || side === 'bottom' ? 'row' : 'column'} on the ${side}. Shift-click: 5.`} onClick={(e) => grow(side, e.shiftKey ? -5 : -1)}>−</button>
                        <span>{side[0].toUpperCase() + side.slice(1)}</span>
                        <button className="tbe-mini-btn" aria-label={`Add a ${side === 'top' || side === 'bottom' ? 'row' : 'column'} on the ${side}`} data-tip={`Add a ${side === 'top' || side === 'bottom' ? 'row' : 'column'} on the ${side}. Shift-click: 5.`} onClick={(e) => grow(side, e.shiftKey ? 5 : 1)}>+</button>
                      </div>
                    ))}
                    <div className="tbe-grow-mid">{w}×{h}</div>
                  </div>
                )}
                {editable && (
                  <div className="tbe-btns tbe-rowcol-btns">
                    <button className={`btn sm${rowsMode ? ' on' : ''}`} aria-pressed={rowsMode} data-testid="rows-mode" onClick={() => { setRowsMode(!rowsMode); gutterHover.current = null; requestDraw(); }} data-tip={rowsMode ? 'Rows and columns is on: on the map’s top and left edges, a + between two lines inserts one there and a − on a line deletes it (Alt+click +: copy the line beside it). Click to turn off' : 'Rows and columns: shows + and − on the map’s top and left edges to insert or delete whole rows and columns anywhere'}>Rows and columns</button>
                    <button className="btn sm" data-testid="add-border" onClick={addWallBorder} data-tip="Add a wall border: a wall round the map’s edge where it is floor or empty space (pieces on the edge stay). Growing the map never adds one">Add a wall border</button>
                  </div>
                )}
              </section>
              {editable && (
                <section className="tbe-sec">
                  <h3>Shape</h3>
                  <div className="tbe-btns">
                    <button className="btn sm" onClick={roundCorners} data-tip="Round corners: puts diagonal corner tiles in the square corners of every wall on the map, so balls glide round them">Round corners</button>
                    <button className="btn sm" onClick={mirrorLeft} data-tip="Rebuild right half: copies the left half onto the right with team tiles swapped, so both teams get the same map">Rebuild right half</button>
                  </div>
                  <p className="muted small">Copies the left half to the right with team tiles swapped, {sym === 'rotate' ? 'turned around the center' : 'mirrored'} ({sym === 'none' ? 'pick Turned with M to rotate' : SYM_LABEL[sym].toLowerCase()}).</p>
                </section>
              )}
              {stats && (
                <section className="tbe-sec">
                  <h3>On this map</h3>
                  <div className="tbe-stats">
                    <span><b>{stats.floor}</b> floor</span>
                    <span><b>{stats.flags}</b> flags</span>
                    <span><b>{stats.spawns}</b> spawns</span>
                    <span><b>{stats.boosts}</b> boosts</span>
                    <span><b>{stats.spikes}</b> spikes</span>
                    <span><b>{stats.powerups}</b> powerups</span>
                    <span><b>{stats.gates}</b> gates</span>
                    <span><b>{stats.portals}</b> portals</span>
                  </div>
                </section>
              )}
              {ownPublished && (
                <section className="tbe-sec">
                  <h3>Published</h3>
                  <div className="tbe-btns">
                    <button className="btn sm" onClick={() => copyLink(def.id)} data-tip="Copy link: copies the link to the map's public page"><I.IShare size={15} />Copy link</button>
                    {!MAP_PIN_ON && <button className="btn sm ghost danger-text" onClick={() => unpublish(def.id, def.name)} data-tip="Unpublish: takes the map off the map list and stops its link working. Your draft stays.">Unpublish</button>}
                  </div>
                  {MAP_PIN_ON && <p className="muted small">Published versions can’t be unpublished. Delete a map from its page.</p>}
                </section>
              )}
              
            </>
          )}
          {shownTab === 'stamps' && (
            <section className="tbe-sec">
              {!editable && <p className="muted small">Remix this map to use stamps.</p>}
              {clip && (
                <button className="tbe-stamp clipboard" disabled={!editable} data-tip="Clipboard: your last copy. Click it, then click the map to place it." onClick={() => startPaste(clip)}>
                  <StampPreview clip={clip} />
                  <span><b>Clipboard</b><span className="muted small">{clip.w}×{clip.h} · Ctrl+V to paste</span></span>
                </button>
              )}
              {/* earlier copies (Ctrl+C or X), from any map: click one to paste it */}
              {clipHistory.length > 1 && (
                <div className="tbe-cliphist" data-testid="clip-history">
                  <div className="tbe-cliphist-head">
                    <h3>Earlier copies</h3>
                    <button className="btn sm ghost" data-tip="Clear: forgets the earlier copies; your last copy stays" onClick={() => { const keep = clipHistory.slice(0, 1); writeClipHistory(keep); setClipHistory(keep); }}>Clear</button>
                  </div>
                  <div className="tbe-stamps">
                    {clipHistory.slice(1).map((e) => (
                      <button key={e.at} className="tbe-stamp" disabled={!editable} data-tip={`Copied ${ago(e.at)}. Click it, then click the map to place it.`} onClick={() => startPaste(e.clip)}>
                        <StampPreview clip={e.clip} />
                        <span className="muted small">{e.clip.w}×{e.clip.h} · {ago(e.at)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <MyStamps me={me} editable={editable} source={() => (sel ? ownClip(liftNow(def, sel, false).clip) : clip)} onPick={startPaste} preview={(c) => <StampPreview clip={c} />} say={(text, err) => setMsg({ text, err })} />
              <h3>Built-in</h3>
              <div className="tbe-stamps">
                {STAMPS.map((s) => (
                  <StampCard key={s.id} stamp={s} disabled={!editable} onPick={() => startPaste(s.clip)} />
                ))}
              </div>
              <p className="muted small">Click a stamp, then click the map to place it. R turns it, H and Y flip it. With symmetry on, the other side gets a matching copy.</p>
              <CommunityStamps me={me} editable={editable} onPick={startPaste} preview={(c) => <StampPreview clip={c} />} say={(text, err) => setMsg({ text, err })} />
            </section>
          )}
          {/* map scripts (editor/scriptsPanel.tsx) */}
          {shownTab === 'scripts' && MAP_SCRIPTS_ON && <ScriptsPanel def={def} editable={editable} commit={commit} hover={hoverPos.current ?? undefined} openMap={(d, note) => void startNew(d, note)} />}
          {shownTab === 'check' && (
            <section className="tbe-sec">
              {problems.length === 0 ? (
                <div className="tbe-ok"><I.ICheck size={18} />Ready to play. Test it with bots, then publish.</div>
              ) : (
                <ul className="tbe-problems">
                  {problems.map((p) => (
                    <li key={p.text} className={`tbe-prob ${p.level}${p.cells.length ? ' at' : ''}`} onClick={p.cells.length ? () => showProblem(p) : undefined}>
                      {p.level === 'error' ? <I.IAlert size={15} /> : <span className="dot" />}
                      <span className="tbe-prob-text">{withPicks(p, pickTile)}</span>
                      {p.cells.length > 0 && <button className="tbe-prob-show" data-tip="Show: centers the map on this problem and flashes its tiles" onClick={(e) => { e.stopPropagation(); showProblem(p); }}>Show</button>}
                    </li>
                  ))}
                </ul>
              )}
              {errors.length === 0 && problems.length > 0 && <p className="muted small">These are hints. The map can be played and published as it is.</p>}
              {errors.length > 0 && <p className="muted small">Red problems block testing and publishing.</p>}
              <div className="tbe-quality" data-testid="check-quality"><QualityBreakdownM q={quality} mode={def.mode} /></div>
              <div className="tbe-tp-line"><ClassicGameBadge def={def} /></div>
              <MapPowerupsLine def={def} always />
              <BotPlaytest def={canon} blocked={errors.length > 0} />
              {!me && <p className="muted small"><Link to="/account">Sign in</Link> to publish and keep drafts on your account. Testing works without one.</p>}
            </section>
          )}
        </div>
        {coachDocked && tutorial}
        {coachDocked && quickStart}
      </aside>

      {/* ---------- dialogs ---------- */}
      {modal && (
        <div className="tbe-modal-back" onPointerDown={(e) => e.target === e.currentTarget && setModal(null)}>
          <div className={`tbe-modal panel ${modal}`} role="dialog" aria-modal="true">
            <button className="tbe-close" aria-label="Close" data-tip="Close · Esc" onClick={() => setModal(null)}><I.IClose size={18} /></button>
            {modal === 'help' && <HelpBody />}
            {modal === 'share' && shareId && (
              <div className="tbe-share">
                <h2>Share {viewing ? viewing.name : def.name}</h2>
                <p className="muted">{mine?.maps.find((m) => m.id === shareId)?.visibility === 'private' ? 'It’s private: only you can open this link. Host a game on it to play with others.' : 'Anyone with the link can look at the map, test it with bots and remix it.'}</p>
                <div className="tbe-linkrow">
                  <input readOnly value={shareUrl(shareId)} onFocus={(e) => e.currentTarget.select()} data-tip="The map's public page link" />
                  <button className="btn primary sm" data-tip="Copy link: copies the map's public page link" onClick={() => copyLink(shareId)}><I.IShare size={15} />Copy link</button>
                </div>
                <p className="tbe-share-open"><Link to={`/map/${encodeURIComponent(shareId)}`} data-testid="share-open">Open its page</Link></p>
                {!viewing && shareId.startsWith('u-') && <TestInQuickPlay id={shareId} />}
                {!viewing && shareId.startsWith('u-') && <NominateBox id={shareId} compact />}
              </div>
            )}
            {modal === 'publish' && (
              <div className="tbe-publish">
                <h2>{ownPublished ? 'Update' : 'Publish'} {def.name}</h2>
                {/* a shared map can't go private again (server/mapPins.ts) */}
                <VisibilityPicker value={pubVis} onChange={setPubVis} disabled={busy} locked={MAP_PIN_ON && ownPublished && !me?.admin && (mine?.maps.find((m) => m.id === def.id)?.visibility ?? 'public') !== 'private' ? { opts: ['private'], why: 'Shared maps can’t go private.' } : undefined} />
                {/* credit and royalties for someone else's map (server/mapCredit.ts): imports name theirs already */}
                {def.source && !isRemix(def) && def.source.from !== 'Credit' ? (
                  def.source.author && def.source.author !== 'unknown' && (
                    <p className="tbe-credit-note muted small">Original author: <b>{def.source.author}</b>. They get {AUTHOR_PCT}% of its royalties once they claim them; you keep {IMPORTER_PCT}%.</p>
                  )
                ) : !isRemix(def) && (
                  <div className="tbe-credit">
                    <label className="tbe-credit-on" data-tip={`Give credit: name who made the original. They get ${AUTHOR_PCT}% of its royalties once they claim them.`}>
                      <input type="checkbox" checked={pubCredit.on} disabled={busy} onChange={(e) => setPubCredit({ ...pubCredit, on: e.target.checked })} data-testid="credit-on" />
                      Give credit to someone else
                    </label>
                    {pubCredit.on && (
                      <>
                        <input placeholder="Original author" aria-label="Original author" data-tip="Original author: who made the map you based this on" maxLength={60} value={pubCredit.name} disabled={busy} onChange={(e) => setPubCredit({ ...pubCredit, name: e.target.value })} data-testid="credit-name" />
                        <input placeholder="Link (optional)" aria-label="Link to the original" data-tip="Link: where the original map can be found, if anywhere" maxLength={200} value={pubCredit.url} disabled={busy} onChange={(e) => setPubCredit({ ...pubCredit, url: e.target.value })} />
                        <p className="muted small">They get {AUTHOR_PCT}% of its royalties once they claim them; you keep {IMPORTER_PCT}%. They claim by verifying their ClassicGame name, or through support.</p>
                      </>
                    )}
                  </div>
                )}
                {MAP_PIN_ON && clearSt && clearSt !== 'loading' && clearSt.need && (
                  clearSt.cleared ? (
                    <p className="tbe-clear ok small" data-testid="publish-cleared"><IconCheck size={14} />Cleared by {clearSt.cleared.by} in {fmtClear(clearSt.cleared.ticks)}</p>
                  ) : clearSt.gate !== undefined ? null : (
                    <div className="tbe-clear small" data-testid="publish-clear">
                      <span>{CLEAR_FIRST}</span>
                      <button className="btn sm" disabled={busy} onClick={() => { setModal(null); void testMap(); }} data-tip="Test to clear: a private game of this map; clear it once to publish" data-testid="publish-clear-go"><IconPlay size={14} />Test to clear</button>
                    </div>
                  )
                )}
                {MAP_PIN_ON && <p className="muted small" data-testid="publish-permanent">Published versions can’t be unpublished. Delete a map from its page.</p>}
                <div className="tbe-publish-go">
                  <button className="btn sm ghost" data-tip="Cancel: back to editing; nothing is published" onClick={() => setModal(null)}>Cancel</button>
                  {clearFirst ? (
                    <button className="btn primary sm" data-tut="publish" disabled={busy} onClick={() => void startClear()} data-testid="publish-clear-first"><IconPlay size={15} />{te('editor.clear.first')}</button>
                  ) : (
                  <button className="btn primary sm" data-tut="publish" disabled={busy || needsClear} data-tip={ownPublished ? 'Update: players get these changes in their next game' : `Publish as ${VISIBILITY_INFO[pubVis].label.toLowerCase()}: ${VISIBILITY_INFO[pubVis].desc[0].toLowerCase()}${VISIBILITY_INFO[pubVis].desc.slice(1)}`} onClick={publish}>
                    <IconSpark size={15} />
                    {ownPublished ? 'Update' : pubVis === 'public' ? 'Publish' : `Publish as ${VISIBILITY_INFO[pubVis].label.toLowerCase()}`}
                  </button>
                  )}
                </div>
              </div>
            )}
            {modal === 'share' && !shareId && (
              <div className="tbe-share">
                <h2>Publish to share</h2>
                <p className="muted">Share links work for published maps. Publish this map first.</p>
              </div>
            )}
            {modal === 'mine' && me && (
              /* your drafts, published maps, maps shared with you and the trash, in folders (ui/mapFiles.tsx) */
              <MapFiles
                current={draftId}
                onOpen={(it) => {
                  setModal(null);
                  /* several maps at once: in a tab of its own (or the tab that has it already) */
                  const has = EDITOR_TABS_LIVE && it.kind !== 'map' ? tabOfDraft(it.key) : null;
                  if (has) return void switchTab(has.tid);
                  const go = withNewTab(() => (it.kind === 'map' ? openOwnMap(it.key, mine) : openDraft(it.key)));
                  void go.catch((e) => setMsg({ text: (e as Error).message, err: true }));
                }}
                onChanged={() => void loadMine()}
                onNew={() => { setNewTab('template'); setModal('new'); }}
              />
            )}
            {modal === 'delete' && delWhat() && (() => {
              const w = delWhat()!;
              const name = def.name || 'this map';
              return (
                <div className="tbe-delete" data-testid="delete-dialog">
                  <h2>{w.kind === 'shared' ? `Leave ${name}?` : `Delete ${name}?`}</h2>
                  {w.kind === 'local' && <p className="muted">It's only on this device, so it's gone for good.</p>}
                  {w.kind === 'shared' && <p className="muted">It's shared with you, so only its owner can delete it. Leaving removes it from your maps and you stop editing it. The owner can invite you again.</p>}
                  {w.kind === 'staff' && <p className="muted">{!w.pub ? 'Built-in maps are archived or deleted in Admin, Built-in maps.' : MAP_PIN_ON ? 'Staff archive: it goes private for everyone but its maker and admins, and it’s kept. Making it public again restores it. The audit log records it.' : 'Staff delete: it leaves the map list for everyone and its link stops working. It can’t be undone. The audit log records it.'}</p>}
                  {w.kind === 'own' && (
                    <>
                      {(w.draft || !MAP_PIN_ON) && <p className="muted">{w.draft ? 'Your draft goes to the Trash in My maps. You can restore it for 30 days, then it’s gone.' : 'It goes to the Trash in My maps. You can restore it for 30 days, then it’s gone.'}</p>}
                      {MAP_PIN_ON && w.pub && w.draft && (
                        <label className="tbe-insp-check" data-testid="delete-permanent">
                          <input type="checkbox" checked={delUnpub} onChange={(e) => setDelUnpub(e.target.checked)} data-testid="delete-pub" />
                          Also delete the published map: it leaves every map list and its page stops opening
                        </label>
                      )}
                      {MAP_PIN_ON && w.pub && !w.draft && <p className="muted" data-testid="delete-permanent">It leaves every map list and its page stops opening. Its plays, ratings and records are kept.</p>}
                      {!MAP_PIN_ON && w.pub && w.draft && (
                        <label className="tbe-insp-check" data-tip="Also unpublish: the published map leaves the map list too, and its link stops working">
                          <input type="checkbox" checked={delUnpub} onChange={(e) => setDelUnpub(e.target.checked)} data-testid="delete-unpub" />
                          Also unpublish it: it leaves the map list and its link stops working
                        </label>
                      )}
                      {!MAP_PIN_ON && w.pub && !w.draft && <p className="muted">It’s published: it leaves the map list and its link stops working.</p>}
                    </>
                  )}
                  <div className="tbe-publish-go">
                    <button className="btn sm ghost" data-tip="Cancel: keeps the map" onClick={() => setModal(null)}>Cancel</button>
                    <button className="btn sm danger" data-tip={w.kind === 'shared' ? 'Leave: takes this shared map out of your maps' : w.kind === 'own' && MAP_PIN_ON && !w.draft ? 'Delete: it leaves every map list and its page stops opening' : w.kind === 'own' ? 'Delete: moves it to the Trash in My maps for 30 days' : w.kind === 'local' ? 'Delete: it is only on this device, so it is gone for good' : 'Staff: archives this map'} data-testid="delete-go" disabled={busy || (w.kind === 'staff' && !w.pub)} onClick={() => void deleteMap()}>
                      <IconTrash size={15} />{w.kind === 'shared' ? 'Leave' : MAP_PIN_ON && w.kind === 'staff' ? 'Archive' : 'Delete'}
                    </button>
                  </div>
                </div>
              );
            })()}
            {modal === 'playtest' && collab.current && (
              <PlaytestPanel
                collab={collab.current}
                role={collabRole}
                pt={pt}
                peers={peers}
                keys={ptKeys}
                myName={me ? me.displayName || me.name : null}
                behind={ptBehind}
                busy={ptBusy || collabStatus !== 'live'}
                keep={ptKeep}
                setKeep={setPtKeep}
                onStart={() => void openPlaytestRoom(false)}
                onBringIn={bringIn}
                onJoin={() => { setModal(null); setPtHere(true); }}
                onPeople={collabDoc && !linkInfo ? () => setModal('people') : undefined}
              />
            )}
            {modal === 'room' && me && <RoomPanel onMyMaps={() => setModal('mine')} />}
            {modal === 'unsaved' && unsaved && (
              <UnsavedPanel
                doc={unsaved.doc}
                owner={unsaved.owner && !!me}
                local={unsaved.local}
                canOpen={editable && !!histKey}
                onOpen={(map, copy) => {
                  setModal(null);
                  openUnsaved(map, copy);
                }}
                onDownload={(map) => download(tagballsFile(map))}
                onDropLocal={() => {
                  keepSessionCopy(unsaved.doc, null);
                  setUnsaved({ ...unsaved, local: null });
                }}
                onEmpty={() => setModal(null)}
              />
            )}
            {modal === 'history' && histKey && (
              <HistoryPanel
                histKey={histKey}
                doc={me ? collabDoc ?? draftId : null}
                signedIn={!!me}
                canEdit={editable}
                owner={!!me && (!collabDoc || collabRole === 'owner')}
                by={me ? me.displayName || me.name : 'You'}
                current={canonNow}
                onSavePoint={savePoint}
                onRestore={restoreSnap}
                onFork={forkSnap}
              />
            )}
            {modal === 'people' && me && (draftId || collabDoc) && !linkInfo && (
              <SharePanel
                doc={collabDoc ?? draftId!}
                me={me.id}
                onAdded={goLive}
                onSaveVersion={(note) => saveVersion(note)}
                onOpenVersion={(map) => {
                  setModal(null);
                  commit({ ...defRef.current, ...map, id: defRef.current.id, author: defRef.current.author, source: defRef.current.source });
                  setMsg({ text: 'Version opened. Ctrl+Z to undo.' });
                }}
                onLeft={() => {
                  setModal(null);
                  stopCollab();
                  navigate('/editor', true);
                }}
                onCopyLink={collabDoc ? undefined : () => { setModal(null); void invite(); }}
                canEdit={editable}
              />
            )}
            {modal === 'mine' && !me && (
              <MyMaps
                me={!!me}
                list={mine}
                current={draftId}
                onOpenDraft={(id) => { setModal(null); void withNewTab(() => openDraft(id)).catch((e) => setMsg({ text: e.message, err: true })); }}
                onOpenMap={(id) => { setModal(null); void withNewTab(() => openOwnMap(id, mine)).catch((e) => setMsg({ text: e.message, err: true })); }}
                onDeleteDraft={deleteDraft}
                onUnpublish={unpublish}
                onCopyLink={copyLink}
                onNew={() => { setNewTab('template'); setModal('new'); }}
              />
            )}
            {modal === 'new' && (
              <div className="tbe-new">
                <h2>New map</h2>
                <div className="seg">
                  {(['template', 'blank', 'import'] as const).map((t) => (
                    <button key={t} className={newTab === t ? 'on' : ''} data-tut={`new-${t}`} data-tip={NEW_TAB_TIPS[t]} onClick={() => setNewTab(t)}>{{ blank: 'Blank', template: 'Templates', import: 'Import' }[t]}</button>
                  ))}
                </div>
                {/* (the three key games first: the first view stays simple) */}
                {newTab === 'template' && !tplMore && <KeyTemplates onPick={(t) => void startTemplate(t)} onMore={() => setTplMore(true)} />}
                {/* your default for the + in the tabs, and your own templates (under the key games on Templates) */}
                {newTab !== 'import' && (
                  <>
                    <p className="muted small tbe-new-default" data-testid="new-default"><span>Your default for <b>+</b>:</span><b>{defaultWords(newDef, modeWord)}</b>{(newDef.k !== FIRST_DEFAULT.k || JSON.stringify(newDef) !== JSON.stringify(FIRST_DEFAULT)) && <button type="button" className="tbe-new-reset" data-testid="default-reset" data-tip="Back to the standard default: 36 by 22, a wall border, capture the flag" onClick={() => setNewDef(FIRST_DEFAULT)}>Reset</button>}</p>
                    <MyTemplateRow list={myTemplates} isDefault={(id) => newDef.k === 'mine' && newDef.id === id}
                      onPick={async (t) => { const m = await getTemplate(!!me, t.id); if (!m) return setMsg({ text: 'That template is gone.', err: true }); void startFresh(fromTemplate(m), `Started from your template ${t.name}.`); }}
                      onDefault={(t) => setNewDef({ k: 'mine', id: t.id, name: t.name })}
                      onRename={async (t) => { const n = await promptUi('Rename template', t.name); if (n === null || !n.trim()) return; try { await renameTemplate(!!me, t.id, n.trim().slice(0, 40)); if (newDef.k === 'mine' && newDef.id === t.id) setNewDef({ ...newDef, name: n.trim().slice(0, 40) }); void loadTemplates(); } catch (e) { setMsg({ text: (e as Error).message, err: true }); } }}
                      onDelete={async (t) => { if (!(await confirmUi(`Delete the template ${t.name}?`, { ok: 'Delete', danger: true }))) return; try { await deleteTemplate(!!me, t.id); if (newDef.k === 'mine' && newDef.id === t.id) setNewDef(FIRST_DEFAULT); void loadTemplates(); } catch (e) { setMsg({ text: (e as Error).message, err: true }); } }} />
                  </>
                )}
                {newTab === 'blank' && <BlankForm classic={readClassicMode()} start={newDef.k === 'blank' && JSON.stringify(newDef) !== JSON.stringify(FIRST_DEFAULT) ? newDef : null} onDefault={(b) => setNewDef({ k: 'blank', ...b })} onCreate={(d, cm) => void startNew(cm ? { ...d, classic: true } : d).then((ok) => { if (ok && cm !== readClassicMode()) setClassicMode(cm); if (ok && d.mode === 'ctf') markTutorial('blank'); })} />}
                {newTab === 'template' && tplMore && (
                  <>
                    <button type="button" className="btn sm ghost tbe-tpl-back" data-testid="templates-back" onClick={() => setTplMore(false)}>Back</button>
                    <TemplateGrid items={[...MODE_TEMPLATES.filter((t) => t.group === 'Modes'), ...TEMPLATES.map((t) => ({ ...t, group: 'Starter maps' })), ...MODE_TEMPLATES.filter((t) => t.group !== 'Modes')]} isDefault={(id) => newDef.k === 'builtin' && newDef.id === id} onDefault={(t) => setNewDef({ k: 'builtin', id: t.id, name: t.name })} onPick={(t) => void startTemplate(t)} />
                  </>
                )}
                {newTab === 'import' && (
                  <div className="tbe-import">
                    <h3>ClassicGame map</h3>
                    <form className="tbe-linkrow" onSubmit={(e) => { e.preventDefault(); void importFm(fmInput); }}>
                      <input placeholder="Fortunate Maps link or number" data-tip="Paste a map's Fortunate Maps link, or just its number" value={fmInput} onChange={(e) => { setFmInput(e.target.value); setFmErr(''); }} autoFocus />
                      <button className="btn sm primary" disabled={busy || !fmInput.trim()} data-tip="Import: loads that map as a new draft, keeping its author's name">Import</button>
                    </form>
                    {fmErr && <p className="tbe-import-err" role="alert" data-testid="fm-err">{fmErr}</p>}
                    <label className="btn sm ghost" data-tip="Choose a map's .png and .json from your computer, both at once">
                      <IconUpload size={15} />
                      Or choose PNG and JSON files
                      <input type="file" accept=".png,.json,image/png,application/json" multiple hidden onChange={(e) => e.target.files?.length && importPng(e.target.files)} />
                    </label>
                    <h3>TagBalls map</h3>
                    <label className="btn sm ghost" data-tip="Open a TagBalls map file you exported or were sent">
                      <IconUpload size={15} />
                      Open a TagBalls JSON file
                      <input type="file" accept=".json,.tbmap,application/json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
                    </label>
                    <p className="muted small">Imports keep the original author's name. Publish someone else's map only with their permission.</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- pieces ---------- */

/* Features as the game draws them, plus a dashed outline on gates that start open, which are otherwise invisible. */
/* The editor's view of a multi-layer map (see layerArt in Editor): each layer drawn on its own, then put together. */
interface LayerArt { active: ParsedMap; air: boolean; under: ParsedMap[]; over: ParsedMap[] }
function drawLayered(bg: CanvasRenderingContext2D, la: LayerArt, P: number, r: { x0: number; y0: number; x1: number; y1: number }) {
  const W = (r.x1 - r.x0) * P, H = (r.y1 - r.y0) * P;
  /* air: a floor above the ground, drawn as the game draws it (render.ts airView): its open air is empty space, so
     its railings get their outer edges and it never paints wall over the floors below */
  const art = (m: ParsedMap, air: boolean) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    drawStatic(g, air ? { ...m, grid: m.grid.map((row, y) => row.map((ch, x) => (isOpenAir(m, x, y) ? ' ' : ch))) } : m, P, true, r);
    g.setTransform(P, 0, 0, P, -r.x0 * P, -r.y0 * P);
    for (const f of m.features) if (f.x >= r.x0 - 1 && f.y >= r.y0 - 1 && f.x <= r.x1 && f.y <= r.y1) drawFeatureEd(g, f);
    return c;
  };
  bg.setTransform(1, 0, 0, 1, 0, 0);
  bg.fillStyle = '#05070e';
  bg.fillRect(0, 0, W, H);
  /* floors below, the nearest clearest */
  /* (the first is the ground; the others are floors above it, with open air) */
  la.under.forEach((m, k) => {
    bg.globalAlpha = 0.5 * Math.pow(0.6, la.under.length - 1 - k);
    bg.drawImage(art(m, k > 0), 0, 0);
  });
  bg.globalAlpha = 1;
  /* the layer you edit; on a floor above the ground, its open air (wall with no floor beside it) shows what's below */
  const top = art(la.active, la.air);
  if (la.air) {
    const g = top.getContext('2d')!;
    g.setTransform(P, 0, 0, P, -r.x0 * P, -r.y0 * P);
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) if (isOpenAir(la.active, x, y)) g.clearRect(x, y, 1, 1);
    bg.globalAlpha = 0.22;
    bg.fillStyle = '#7fb4ff';
    bg.setTransform(P, 0, 0, P, -r.x0 * P, -r.y0 * P);
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) if (isOpenAir(la.active, x, y) && (x + y) % 2 === 0) bg.fillRect(x + 0.42, y + 0.42, 0.16, 0.16);
    bg.setTransform(1, 0, 0, 1, 0, 0);
    bg.globalAlpha = 1;
  }
  bg.drawImage(top, 0, 0);
  /* floors above: only their outline (where they meet open air), so they never cover the layer you edit */
  bg.setTransform(P, 0, 0, P, -r.x0 * P, -r.y0 * P);
  const t = Math.max(1 / P, 0.06);
  la.over.forEach((m, k) => {
    bg.fillStyle = `rgba(160,195,255,${0.5 * Math.pow(0.6, k)})`;
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && !isOpenAir(m, x, y);
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) {
      if (!solid(x, y)) continue;
      if (!solid(x, y - 1)) bg.fillRect(x, y, 1, t);
      if (!solid(x, y + 1)) bg.fillRect(x, y + 1 - t, 1, t);
      if (!solid(x - 1, y)) bg.fillRect(x, y, t, 1);
      if (!solid(x + 1, y)) bg.fillRect(x + 1 - t, y, t, 1);
    }
  });
  bg.setTransform(1, 0, 0, 1, 0, 0);
}

function drawFeatureEd(g: CanvasRenderingContext2D, f: ParsedMap['features'][number]) {
  drawFeatureIdle(g, f);
  if (f.type === 'gate' && f.gateDefault === 'off') {
    g.save();
    g.strokeStyle = 'rgba(124,227,139,0.75)';
    g.lineWidth = 0.07;
    g.setLineDash([0.14, 0.1]);
    g.strokeRect(f.x + 0.1, f.y + 0.1, 0.8, 0.8);
    g.restore();
  }
}

/* A number that applies on Enter or when you leave the box, so typing 40 never passes through 4. */
/* a map-wide default: a number, or empty for the game's own (shown as the placeholder) */
function DefaultNum({ value, placeholder, max, suffix, disabled, onSet }: { value: number | undefined; placeholder: string; max: number; suffix?: string; disabled: boolean; onSet: (v: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => setText(value === undefined ? '' : String(value)), [value]);
  const apply = () => {
    const t = text.trim();
    if (t === '') return value !== undefined && onSet(undefined);
    const v = Number(t);
    if (!Number.isFinite(v)) return setText(value === undefined ? '' : String(value));
    const c = Math.max(0, Math.min(max, v));
    if (c !== value) onSet(c);
    setText(String(c));
  };
  return (
    <span className="tbe-defnum">
      <input inputMode="decimal" value={text} placeholder={placeholder} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      <span className="muted small">{suffix ?? ''}</span>
    </span>
  );
}

/* the status bar's map size: a click opens width and height to type, Enter sets both (one undo step) */
function SizeChip({ w, h, disabled, onSet }: { w: number; h: number; disabled: boolean; onSet: (w: number, h: number) => void }) {
  const [open, setOpen] = useState(false);
  const [tw, setTw] = useState(String(w));
  const [th, setTh] = useState(String(h));
  const boxRef = useRef<HTMLFormElement>(null);
  useEffect(() => { if (!open) { setTw(String(w)); setTh(String(h)); } }, [w, h, open]);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!boxRef.current?.parentElement?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, [open]);
  const ok = (v: string) => Number.isInteger(Number(v)) && Number(v) >= MAP_SIDE_MIN && Number(v) <= MAP_SIDE_MAX;
  return (
    <span className="tbe-size-chip-box">
      <button className={`tbe-size-chip${open ? ' on' : ''}`} data-testid="size-chip" disabled={disabled} aria-expanded={open} data-tip="Map size: click to type it, or drag the map's edges" onClick={() => setOpen(!open)}>
        {w} × {h}
      </button>
      {open && (
        <form ref={boxRef} className="tbe-size-pop" data-testid="size-pop" onSubmit={(e) => { e.preventDefault(); if (!ok(tw) || !ok(th)) return; setOpen(false); onSet(Number(tw), Number(th)); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setOpen(false); }}>
          <label>W<input type="number" min={MAP_SIDE_MIN} max={MAP_SIDE_MAX} value={tw} aria-invalid={!ok(tw)} data-testid="size-w" autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => setTw(e.target.value)} /></label>
          <span className="muted">×</span>
          <label>H<input type="number" min={MAP_SIDE_MIN} max={MAP_SIDE_MAX} value={th} aria-invalid={!ok(th)} data-testid="size-h" onFocus={(e) => e.currentTarget.select()} onChange={(e) => setTh(e.target.value)} /></label>
          <button className="btn small" data-testid="size-set" disabled={!ok(tw) || !ok(th)}>Set</button>
          <span className={`small tbe-size-pop-lim${ok(tw) && ok(th) ? ' muted' : ' bad'}`}>{MAP_SIDE_MIN} to {MAP_SIDE_MAX} a side · grows right and down</span>
        </form>
      )}
    </span>
  );
}
function SizeInput({ value, disabled, onSet }: { value: number; disabled: boolean; onSet: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const cancel = useRef(false);
  useEffect(() => setText(String(value)), [value]);
  const apply = () => {
    const v = cancel.current ? value : Math.round(Number(text));
    cancel.current = false;
    if (Number.isFinite(v) && v !== value) onSet(v);
    else setText(String(value));
  };
  return (
    <input
      type="number" min={MAP_SIDE_MIN} max={MAP_SIDE_MAX} value={text} disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { cancel.current = true; e.currentTarget.blur(); } }}
    />
  );
}

function BlankForm({ onCreate, classic, start, onDefault }: { onCreate: (d: MapDef, classic: boolean) => void; classic: boolean; start: { w: number; h: number; mode: MapDef['mode']; fill: Fill } | null; onDefault: (b: { w: number; h: number; mode: MapDef['mode']; fill: Fill }) => void }) {
  const [cm, setCm] = useState(classic);
  const [bw, setBw] = useState(start?.w ?? 36);
  const [bh, setBh] = useState(start?.h ?? 22);
  const [mode, setMode] = useState<MapDef['mode']>(start?.mode ?? 'ctf');
  /* how it starts: all floor (as New › Blank always has), a wall border, or empty space */
  const [fill, setFill] = useState<Fill>(start?.fill ?? 'floor');
  const sizes: [string, number, number][] = [['Small', 30, 18], ['Medium', 44, 26], ['Large', 60, 36]];
  /* width and height within the engine's limits (whole tiles) */
  const fits = (n: number) => Number.isInteger(n) && n >= MAP_SIDE_MIN && n <= MAP_SIDE_MAX;
  const ok = fits(bw) && fits(bh);
  return (
    <form className="tbe-blank" onSubmit={(e) => { e.preventDefault(); if (ok) onCreate(blankFrom(bw, bh, cm && mode !== 'ctf' && mode !== 'nf' ? 'ctf' : mode, fill), cm); }}>
      <div className="tbe-presets">
        {sizes.map(([n, a, b]) => (
          <button type="button" key={n} className={`tbe-preset${bw === a && bh === b ? ' on' : ''}`} data-tut={`preset-${n.toLowerCase()}`} data-tip={`${n}: ${a} by ${b} tiles`} onClick={() => { setBw(a); setBh(b); }}>
            <span className="tbe-preset-box" style={{ aspectRatio: `${a} / ${b}`, width: `${a * 1.3}px` }} />
            <b>{n}</b>
            <span className="muted small">{a}×{b}</span>
          </button>
        ))}
      </div>
      <div className="tbe-size">
        <label data-tip={`Width: the new map's width in tiles, ${MAP_SIDE_MIN} to ${MAP_SIDE_MAX}`}>Width<input type="number" min={MAP_SIDE_MIN} max={MAP_SIDE_MAX} step={1} value={Number.isFinite(bw) ? bw : ''} aria-invalid={!fits(bw)} data-testid="blank-w" onChange={(e) => setBw(e.target.value === '' ? NaN : Number(e.target.value))} /></label>
        <span className="muted">×</span>
        <label data-tip={`Height: the new map's height in tiles, ${MAP_SIDE_MIN} to ${MAP_SIDE_MAX}`}>Height<input type="number" min={MAP_SIDE_MIN} max={MAP_SIDE_MAX} step={1} value={Number.isFinite(bh) ? bh : ''} aria-invalid={!fits(bh)} data-testid="blank-h" onChange={(e) => setBh(e.target.value === '' ? NaN : Number(e.target.value))} /></label>
        <label data-tip="Mode: the game the new map is for. You can change it later on the Map tab.">Mode
          <select value={mode} onChange={(e) => setMode(e.target.value as MapDef['mode'])}>
            <option value="ctf">Capture the flag</option>
            <option value="nf">Neutral flag</option>
            <option value="infect">Infection</option>
            <option value="trails">Light trails</option>
            <option value="hang">Hangout</option>
          </select>
        </label>
      </div>
      <p className={`small tbe-size-lim${ok ? ' muted' : ' bad'}`} data-testid="blank-limits">{MAP_SIDE_MIN} to {MAP_SIDE_MAX} tiles a side</p>
      <div className="tbe-insp-seg tbe-blank-fill" role="group" aria-label="Start with" data-testid="blank-fill">
        {(['floor', 'walled', 'empty'] as const).map((f) => (
          <button type="button" key={f} className={fill === f ? 'on' : ''} aria-pressed={fill === f} data-fill={f} data-tip={f === 'floor' ? 'All floor, no walls (the map’s edge stops balls)' : f === 'walled' ? 'Floor with a wall round the edge' : 'Empty space: nothing, paint the floor where you want it'} onClick={() => setFill(f)}>{FILL_NAMES[f]}</button>
        ))}
      </div>
      <label className="tbe-insp-check" data-testid="blank-classic" data-tip="Start in Classic mode: only what the classic game has, and the simple tools. Switch to All pieces any time in the top bar.">
        <input type="checkbox" checked={cm} onChange={(e) => setCm(e.target.checked)} /> Start in Classic mode
      </label>
      <div className="tbe-blank-go">
        <button className="btn primary" data-tut="create-blank" data-testid="create-blank" disabled={!ok} data-tip="Create blank map: this size, mode and start"><IconPlus size={16} />Create blank map</button>
        <button type="button" className="btn sm ghost" data-testid="blank-default" disabled={!ok} data-tip="Use as my default: the + in the tabs makes a map of this size, mode and start at once" onClick={() => onDefault({ w: bw, h: bh, mode, fill })}>Use as my default</button>
      </div>
    </form>
  );
}

function MyMaps(props: {
  me: boolean;
  list: MineList | null;
  current: string | null;
  onOpenDraft(id: string): void;
  onOpenMap(id: string): void;
  onDeleteDraft(row: DraftRow): void;
  onUnpublish(id: string, name: string): void;
  onCopyLink(id: string): void;
  onNew(): void;
}) {
  const { list } = props;
  if (!props.me) {
    return (
      <div className="tbe-mine">
        <h2>My maps</h2>
        <div className="tbe-empty">
          <I.ICloud size={28} />
          <b>Keep every map you make</b>
          <p className="muted">Sign in to save drafts to your account as you edit, open them on any device, and publish. Right now your map is saved on this device only.</p>
          <Link to="/account" className="btn primary sm">Sign in</Link>
        </div>
      </div>
    );
  }
  const published = new Set(list?.maps.map((m) => m.id));
  return (
    <div className="tbe-mine">
      <h2>My maps</h2>
      {!list ? (
        <div className="tbe-rows">{[0, 1, 2].map((i) => <div key={i} className="skel tbe-row-skel" />)}</div>
      ) : (
        <>
          <h3>Drafts <span className="muted">{list.drafts.length}</span></h3>
          {list.drafts.length === 0 ? (
            <div className="tbe-empty small-empty">
              <p className="muted">No drafts yet. Anything you edit saves here every few seconds.</p>
              <button className="btn sm" data-tip="New map: a blank map, a template or an import" onClick={props.onNew}><IconPlus size={15} />New map</button>
            </div>
          ) : (
            <ul className="tbe-rows">
              {list.drafts.map((d) => (
                <li key={d.id} className={d.id === props.current ? 'current' : ''}>
                  <button className="tbe-row-main" data-tip="Open this draft" onClick={() => props.onOpenDraft(d.id)}>
                    <b>{d.name}</b>
                    <span className="muted small">{d.w}×{d.h} · {MODE_LABEL[d.mode as MapDef['mode']] ?? 'Capture the flag'} · edited {ago(d.updated)}</span>
                  </button>
                  {d.id === props.current && <span className="pill">Open</span>}
                  {d.published && published.has(d.published) && <span className="pill gray">Published</span>}
                  <button className="tbe-ibtn" aria-label={`Delete ${d.name}`} data-tip="Delete draft: gone for good after you confirm" onClick={() => props.onDeleteDraft(d)}><IconTrash size={15} /></button>
                </li>
              ))}
            </ul>
          )}
          {/* (maps staff archived stay out: My maps lists them under Archived) */}
          <h3>Published <span className="muted">{list.maps.filter((m) => !m.archived).length}</span></h3>
          {!list.maps.some((m) => !m.archived) ? (
            <p className="muted small">Nothing published yet. Publish a map when Check says it's ready.</p>
          ) : (
            <ul className="tbe-rows">
              {list.maps.filter((m) => !m.archived).map((m) => (
                <li key={m.id}>
                  <button className="tbe-row-main" data-tip="Open this published map to edit" onClick={() => props.onOpenMap(m.id)}>
                    <b>{m.name} <VisibilityBadge v={m.visibility} /></b>
                    <span className="muted small">{m.w}×{m.h} · updated {ago(m.updated)}</span>
                  </button>
                  <button className="tbe-ibtn" aria-label={`Copy link to ${m.name}`} data-tip="Copy share link: the link to the map's public page" onClick={() => props.onCopyLink(m.id)}><I.IShare size={15} /></button>
                  {!MAP_PIN_ON && <button className="btn sm ghost" data-tip="Unpublish: takes the map off the map list and stops its link working. Your draft stays." onClick={() => props.onUnpublish(m.id, m.name)}>Unpublish</button>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/* a problem's text with its tile words as buttons (check.ts picks): "needs a [red flag] and a [blue flag]" */
function withPicks(p: Problem, pick: (ch: string) => void): React.ReactNode {
  if (!p.picks?.length) return p.text;
  const out: React.ReactNode[] = [];
  let rest = p.text;
  for (const [word, ch] of p.picks) {
    const i = rest.indexOf(word);
    if (i < 0) continue;
    out.push(rest.slice(0, i));
    out.push(
      <button key={word} type="button" className="tbe-pick" onClick={(e) => { e.stopPropagation(); pick(ch); }} title={`Pick the ${LEGEND[ch]?.name.toLowerCase() ?? 'tile'}`}>
        {word}
      </button>,
    );
    rest = rest.slice(i + word.length);
  }
  out.push(rest);
  return out;
}

/* a remix's link to its original, as a page on this site: the map page (old remixes linked the editor) */
function creditLink(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url, location.origin);
    if (u.origin !== location.origin) return null;
    const m = u.searchParams.get('map');
    if (u.pathname === '/editor' && m) return `/map/${encodeURIComponent(m)}`;
    return u.pathname + u.search;
  } catch {
    return null;
  }
}

/* the marching ants rest this long after the last pointer, key or wheel input */
const ANTS_REST_MS = 4000;

const KEYS: [string, [string, string][]][] = [
  ['Tools', [['V or S', 'Pointer: pick (pieces before tiles), box, move'], ['I', 'Eyedropper (pointing at a tile: pick it)'], ['B', 'Paint (Draw)'], ['L', 'Line'], ['U', 'Box'], ['Shift + U', 'Outline: a box\'s border'], ['Alt + [ ]', 'Draw\'s brush size: 1, 2 or 3'], ['F', 'Fill'], ['Q', 'Eraser: everything under the brush (Shift-drag a box, [ ] size)'], ['D', 'Draw wall: pen, curves and shapes'], ['J', 'Free objects: anywhere, any angle'], ['A', 'Contraptions'], ['T', 'Track for moving hazards'], ['N', 'Sign: a note balls read as they roll over'], ['W, K or P', 'Wire: buttons to gates, portals to portals, swap pads to swap pads']]],
  ['Pieces', [['Ctrl/⌘ F', 'Search pieces'], ['[ ]', 'Previous or next tile'], ['{ }', 'Previous or next section'], ['# . * @ % = ( ) < > ^ 1 3 7 9', 'Pick that tile'], ['Alt + click', 'Pick a tile (Pointer, on a piece: the next thing under it)'], ['Shift + Alt + click', 'Paint: change a wall’s material in place (Fill: the whole wall)'], ['Ctrl/⌘ + click', 'Show its settings, keeping the tool'], ['Right-click', 'Erase to floor (Pointer: the tile menu)']]],
  ['Selection', [['Ctrl/⌘ C', 'Copy'], ['Ctrl/⌘ X or X', 'Cut'], ['Ctrl/⌘ V', 'Paste (click to place, Shift-click to keep going)'], ['Ctrl/⌘ D', 'Duplicate beside it'], ['Shift + click', 'Pointer: add or remove'], ['Delete', 'Delete what is picked; again for the floor (only floor: it goes at once)'], ['Shift + Delete', 'Clear to empty: everything in the area, floor and decoration too'], ['Alt + drag', 'Eraser: the floor too'], ['R / Shift R', 'Turn right or left (nothing picked: turns the brush, like a conveyor)'], ['Alt R / Alt Shift R', 'Turn each in place'], ['H / Y', 'Flip left-right or up-down'], ['Arrows', 'Nudge (Shift: 5 tiles)'], ['Ctrl/⌘ A', 'Select all'], ['Ctrl/⌘ Shift A', 'Select all like this (same kind and material; on floor, all the floor)'], ['Esc', 'Cancel']]],
  ['Edit', [['Ctrl/⌘ Z', 'Undo'], ['Ctrl/⌘ Shift Z or Ctrl Y', 'Redo'], ['Right-click', 'Tile menu: duplicate, play from here and more'], ['Ctrl/⌘ S', 'Save now'], ['F2', 'Rename the map'], ['M', 'Symmetry: off, mirror, turned'], ['O', 'Keep existing: paint only empty floor'], ['E', 'Play here: click where to start (E again: your last spot), and back'], ['Shift E', 'Play from the spawn'], ['R', 'Playing: restart']]],
  ['Draw wall (D)', [['V A P F', 'Select, edit points, pen, freehand'], ['R O Q', 'Rectangle, circle, measure'], ['Click / drag', 'Pen: a corner / a smooth curve (Alt: break the handle)'], ['A', 'Pen: arcs on or off'], ['3 or 3,45 Enter', 'Pen: the next point that far (at that angle)'], ['Shift', 'Snap to 15°, even sides'], ['Shift U S I X', 'Union, subtract, intersect, exclude'], ['Ctrl/⌘ G', 'Group (Shift: ungroup)'], ['Ctrl/⌘ D', 'Duplicate'], ['[ ]', 'Send back, bring forward'], ['Double-click', 'Edit points, or go into a group'], ['Esc', 'Done, or out of a group']]],
  ['View', [['Wheel or pinch', 'Zoom'], ['Space or Ctrl/⌘ + drag', 'Pan (a middle drag too)'], ['Two-finger scroll', 'Pan, on a trackpad (View, Scroll to change it)'], ['+ / −', 'Zoom in or out'], ['0 or Shift + 1', 'Fit to screen'], ['Ctrl/⌘ 0', 'Zoom 100%'], ['G', 'Grid'], ['Shift T', '3D view: right or Alt drag tilts and turns'], ['PgUp / PgDn', 'Layer above or below'], ['Alt V', 'View filters: hide, lock, solo'], ['Alt S', 'Solo what is under the pointer'], ['\\', 'Hide or show the panel'], ['Tab', 'Fold or open the panels over the map'], ['?', 'This list']]],
  ...(EDITOR_TABS_LIVE ? [['Maps', [['Ctrl/⌘ C then V', 'Copy and paste between maps, tabs and windows'], ['+ in the tab strip', 'New map, My maps or one on this device'], ['Middle-click a tab', 'Close it'], ['Right-click a tab', 'Open in new window']]] as [string, [string, string][]]] : []),
  ['Decor', [['Shift + O', 'Decor: place props behind the play'], ['Alt + drag', 'Place or move anywhere, off the half tiles'], ['R or Shift + R', 'Turn the picked props'], ['F', 'Flip them'], ['[ ]', 'Smaller or bigger'], ['Esc', 'Stop placing']]],
  ['Touch', [['Tap', 'Place, or pick with the Pointer'], ['Drag', 'Paint, draw or move'], ['Long press', 'The tile menu'], ['Two fingers', 'Pan and pinch to zoom'], ['Long press a tool', 'Its other tools']]],
];
function HelpBody() {
  return (
    <div className="tbe-help">
      <h2>Keyboard shortcuts</h2>
      <div className="tbe-help-grid">
        {KEYS.map(([group, rows]) => (
          <section key={group}>
            <h3>{group}</h3>
            <dl>
              {rows.map(([k, v]) => (
                <div key={k}><dt>{group === 'Touch' ? <b className="tbe-help-touch">{k}</b> : k.split(' ').map((p, i) => (p === 'or' || p === '+' || p === '/' ? <span key={i} className="muted"> {p} </span> : <kbd key={i}>{p}</kbd>))}</dt><dd>{v}</dd></div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <section className="tbe-help-floors" id="drawing">
        <h3>Drawing walls</h3>
        <ol>
          <li><b>Open Draw wall</b> (D). Its tools run down the left of the map; a small triangle means more in a flyout.</li>
          <li><b>Pen</b> (P): click for corners, click and drag for curves. Click the first point to close, Enter to stop.</li>
          <li><b>Shapes</b> (U): rectangles, stars, arcs and ready pieces like loops, pipes and rings. Drag on the map to size one.</li>
          <li><b>Direct select</b> (A): drag points and handles, click a line to add a point, Delete removes one.</li>
          <li><b>Select</b> (V): move, stretch and turn. Drag the dots in its corners to round them.</li>
          <li>Pick shapes to see their settings on the right: modifiers, corners, combine, align and play.</li>
        </ol>
      </section>
      <section className="tbe-help-floors" id="floors">
        <h3>Floors and planes</h3>
        <ol>
          <li><b>Add a layer</b> with Layers ＋ under the map: a floor stacks over the ground (bridges, tunnels, more stories), a plane is a parallel arena.</li>
          <li><b>Paint it.</b> A new floor starts as open air: lay floor where it goes. Switch layers with the tabs or the chip at the bottom.</li>
          <li><b>Connect them.</b> Stairs on a layer lead up to the next; placing one offers to add the floor and its landing. Portals can lead to any layer.</li>
        </ol>
      </section>
    </div>
  );
}

function StampCard({ stamp, disabled, onPick }: { stamp: Stamp; disabled: boolean; onPick: () => void }) {
  return (
    <button className="tbe-stamp" disabled={disabled} onClick={onPick} data-tip={`${stamp.name}: ${stamp.hint}`}>
      <StampPreview clip={stamp.clip} />
      <b>{stamp.name}</b>
    </button>
  );
}

const StampPreview = memo(function StampPreview({ clip }: { clip: Clip }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const m = parseMap(clipAsMap(clip));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const P = Math.max(2, Math.floor(Math.min(96 / m.w, 56 / m.h) * dpr));
    c.width = m.w * P;
    c.height = m.h * P;
    c.style.width = `${(m.w * P) / dpr}px`;
    c.style.height = `${(m.h * P) / dpr}px`;
    const g = c.getContext('2d')!;
    drawStatic(g, m, P, true);
    g.setTransform(P, 0, 0, P, 0, 0);
    for (const f of m.features) drawFeatureEd(g, f);
    g.strokeStyle = 'rgba(255,226,122,0.8)';
    g.lineWidth = 0.08;
    for (const l of m.def.links ?? []) for (const t of l.targets) {
      g.beginPath();
      g.moveTo(l.button[0] + 0.5, l.button[1] + 0.5);
      g.lineTo(t[0] + 0.5, t[1] + 0.5);
      g.stroke();
    }
    g.strokeStyle = 'rgba(180,140,255,0.9)';
    for (const [a, b] of m.def.portals ?? []) {
      g.beginPath();
      g.moveTo(a[0] + 0.5, a[1] + 0.5);
      g.lineTo(b[0] + 0.5, b[1] + 0.5);
      g.stroke();
    }
  }, [clip]);
  return <canvas ref={ref} className="tbe-stamp-art" />;
});

/* the palette's hover card (Editor.tsx showTileCard): a store of its own, so only the card draws as the pointer runs
   along the tiles */
type TileCardAt = { ch: string; x: number; y: number; above: boolean } | null;
type TileCardStore = { get: () => TileCardAt; set: (v: TileCardAt) => void; sub: (f: () => void) => () => void };
function tileCardStore(): TileCardStore {
  let v: TileCardAt = null;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set: (n) => {
      if (n === v || (n && v && n.ch === v.ch && n.x === v.x && n.y === v.y && n.above === v.above)) return;
      v = n;
      subs.forEach((f) => f());
    },
    sub: (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
  };
}
const TileCard = memo(function TileCard({ store, mat }: { store: TileCardStore; mat: WallMat | 'plain' }) {
  const tileCard = useSyncExternalStore(store.sub, store.get);
  if (!tileCard || !LEGEND[tileCard.ch]) return null;
  const c = tileCard.ch;
  const own = CHAR_MAT[c];
  const matName = (mm: string) => (mm === 'slick' ? 'Slick sticky' : mm[0].toUpperCase() + mm.slice(1));
  return (
    <div className={`tbe-tilecard${tileCard.above ? ' above' : ''}`} role="tooltip" style={{ left: tileCard.x, top: tileCard.y }}>
      <TileIcon ch={c} big mat={takesMat(c) && mat !== 'plain' ? mat : undefined} />
      <div>
        <b>{LEGEND[c].name}</b>
        <p>{LEGEND[c].tip}</p>
        {(TYPED_TILES.has(c) || own || (takesMat(c) && mat !== 'plain') || turnsWithR(c)) && (
          <span className="muted small">
            {[
              TYPED_TILES.has(c) && <>Key <kbd>{c}</kbd></>,
              turnsWithR(c) && <><kbd>R</kbd> turns it</>,
              isStairChar(c) && 'Needs a floor above: Layers ＋',
              isStairDownChar(c) && 'Goes on an upper floor',
              own ? `Material: ${matName(own)}` : takesMat(c) && mat !== 'plain' ? `Paints as ${matName(mat).toLowerCase()}` : '',
            ].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && ' · '}{x}</span>)}
          </span>
        )}
      </div>
    </div>
  );
});

/* (mat: a wall or corner drawn in that material, as the palette's Walls row would paint it) */
const TileIcon = memo(function TileIcon({ ch, big, mat }: { ch: string; big?: boolean; mat?: WallMat }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const P = 44;
    c.width = P;
    c.height = P;
    const m = parseMap({ id: 'icon', name: 'i', author: '', mode: 'ctf', tiles: ['...', `.${ch}.`, '...'], ...(mat && takesMat(ch) ? { wallMat: { '1,1': mat } } : {}) });
    const g = c.getContext('2d')!;
    const bigC = document.createElement('canvas');
    bigC.width = 3 * P;
    bigC.height = 3 * P;
    const bg = bigC.getContext('2d')!;
    drawStatic(bg, m, P);
    bg.setTransform(P, 0, 0, P, 0, 0);
    for (const f of m.features) drawFeatureEd(bg, f);
    /* a ball pit's icon has its balls in it */
    if (ch === PIT_TILE) drawPit(bg, m, undefined, () => true, false);
    g.drawImage(bigC, P, P, P, P, 0, 0, P, P);
  }, [ch, mat]);
  return <canvas ref={ref} className={`tile-icon${big ? ' big' : ''}`} />;
});

/* After publishing: new public maps join the hot maps trials by themselves (server/maptests.ts); leave or rejoin here. */
function TestInQuickPlay({ id }: { id: string }) {
  const [state, setState] = useState<{ on: boolean; busy: boolean; err: string } | null>(null);
  useEffect(() => {
    let live = true;
    api<{ test: { status: string; veto?: boolean } | null }>(`/maps/${encodeURIComponent(id)}/stats`)
      .then((r) => live && setState({ on: !r.test?.veto && ['waiting', 'testing', 'hot'].includes(r.test?.status ?? ''), busy: false, err: '' }))
      .catch(() => live && setState({ on: false, busy: false, err: '' }));
    return () => {
      live = false;
    };
  }, [id]);
  if (!state) return null;
  const set = async (on: boolean) => {
    setState({ ...state, busy: true, err: '' });
    try {
      await api(`/maps/${encodeURIComponent(id)}/test`, { method: 'POST', body: { on } });
      setState({ on, busy: false, err: '' });
      if (on) markTutorial('quickplay');
    } catch (e) {
      setState({ ...state, busy: false, err: (e as Error).message });
    }
  };
  return (
    <div className="tbe-test">
      <div>
        <b>{state.on ? 'In the hot maps trials' : 'Hot maps trials'}</b>
        <span className="muted small">Public games try new maps in turn. Players who play it in full vote it into the rotation.</span>
      </div>
      <button className={`btn sm${state.on ? ' ghost' : ''}`} data-tut="start-testing" disabled={state.busy} data-tip={state.on ? 'Leave trials: public games stop trying this map' : 'Join trials: public games try this map in turn with other new ones; players who play it in full vote it into the rotation'} onClick={() => set(!state.on)}>{state.on ? 'Leave trials' : 'Join trials'}</button>
      {state.err && <span className="err small">{state.err}</span>}
    </div>
  );
}

/* the palette's search box */
/* Duplicate: two boxes, a plus in the front one */
function IDup() {
  return (
    <svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      <rect x="3.5" y="3.5" width="11" height="11" rx="2" />
      <rect x="9.5" y="9.5" width="11" height="11" rx="2" />
      <path d="M15 12.5v5M12.5 15h5" />
    </svg>
  );
}
function ISearch() {
  return (
    <svg className="ico" width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m20 20-4.6-4.6" />
    </svg>
  );
}
/* the Moving group's icons: a track, a platform on its path, a patch of moving floor */
/* the elastic band's palette icon: a band pulled into a V by a ball, between two posts */
function BandPalIcon() {
  return (
    <svg width={26} height={26} viewBox="0 0 26 26" aria-hidden style={{ borderRadius: 6, background: '#1b2236' }}>
      <path d="M4 9 Q13 21 22 9" stroke="#3a1026" strokeWidth={3.4} fill="none" strokeLinecap="round" />
      <path d="M4 9 Q13 21 22 9" stroke="#ff5f8f" strokeWidth={2} fill="none" strokeLinecap="round" />
      <circle cx={13} cy={11} r={3.6} fill="#e8edf7" />
      <circle cx={4} cy={9} r={2} fill="#c9d2e3" stroke="#2a3144" />
      <circle cx={22} cy={9} r={2} fill="#c9d2e3" stroke="#2a3144" />
    </svg>
  );
}
const MovingIcon = memo(function MovingIcon({ id }: { id: 'track' | 'platform' | 'mfloor' }) {
  if (id === 'track') return <span className="tbe-tileicon" aria-hidden style={{ display: 'grid', placeItems: 'center', width: 26, height: 26, borderRadius: 6, background: '#1b2236', color: '#78e6ff' }}><ITrack size={20} /></span>;
  return (
    <svg width={26} height={26} viewBox="0 0 26 26" aria-hidden style={{ borderRadius: 6, background: '#1b2236' }}>
      {id === 'platform' ? (
        <>
          <path d="M3 19h20" stroke="#78e6ff" strokeWidth={1.4} strokeDasharray="2 2" />
          <rect x={6} y={10} width={14} height={5} rx={1.5} fill="#c9d4ea" stroke="#5d6b8c" />
          <path d="M21 12.5l3 0M22.5 11l1.5 1.5-1.5 1.5" stroke="#ffd23f" strokeWidth={1.3} fill="none" />
        </>
      ) : (
        <>
          <rect x={4} y={6} width={18} height={14} rx={2} fill="#2c3a58" stroke="#78e6ff" strokeDasharray="2.5 2" />
          <path d="M8 13h9M14 10l3 3-3 3" stroke="#ffd23f" strokeWidth={1.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
});
