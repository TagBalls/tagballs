/* Wrangler bundles a .wasm import as a compiled WebAssembly.Module (the League's QuickJS, leagueQuickjsWorker.ts) */
/* a module's stamp (room_rs.stamp), bundled as text (wrangler.helpers.jsonc rules) */
declare module '*.stamp' {
  const text: string;
  export default text;
}
declare module '*.wasm' {
  const mod: WebAssembly.Module;
  export default mod;
}
declare module '@jitl/quickjs-wasmfile-release-sync/wasm' {
  const mod: WebAssembly.Module;
  export default mod;
}
