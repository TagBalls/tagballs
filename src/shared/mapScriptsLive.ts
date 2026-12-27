/* Map scripts (shared/mapScript.ts, server/mapScriptRoom.ts, editor/scriptsPanel.tsx): small programs a map runs on
   the server. MAP_SCRIPTS_LIVE false hides the editor's Scripts tab, skips the script check in validateMap and keeps
   rooms from running scripts (a saved script stays in the map, untouched). Tests switch it on for themselves with
   globalThis.__TB_MAP_SCRIPTS = true set before this loads. */
const MAP_SCRIPTS_LIVE: boolean = true;
export const MAP_SCRIPTS_ON = MAP_SCRIPTS_LIVE || (globalThis as { __TB_MAP_SCRIPTS?: boolean }).__TB_MAP_SCRIPTS === true;
