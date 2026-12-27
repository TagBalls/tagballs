/// <reference path="./wasm.d.ts" />
import base from '@jitl/quickjs-wasmfile-release-sync';
import wasmModule from './quickjs-metered.wasm';
import { setQuickJS } from './leagueSandbox';

setQuickJS(base, () => wasmModule);
