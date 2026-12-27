/* Several maps at once (editor/docs.ts): drafts per map, in-editor map tabs, copy and paste between maps.
   Off (ON below false): the editor behaves as before (one device draft, in-map clipboard only). Development builds can turn it on
   for a browser with localStorage `tb.dev.editorTabs` = '1' (scripts/editor-tabs-e2e.mjs), or for every browser
   with VITE_EDITOR_TABS=1. */
export const EDITOR_TABS_LIVE: boolean = true;
