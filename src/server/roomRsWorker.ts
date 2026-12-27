/// <reference path="./wasm.d.ts" />
import wasm from './room_rs.wasm';
/* (its stamp as text, a Text rule in wrangler.helpers.jsonc: the build a verified solo run names, roomRsBuild.ts) */
import stamp from './room_rs.stamp';
import { buildOfStamp } from './roomRsBuild';

export const roomRsWorkerModule = (): WebAssembly.Module => wasm;
export const roomRsWorkerBuild = (): string => buildOfStamp(stamp);
