#!/bin/sh
# Builds tb2 (Box2D v3.2.0 patched as build.sh patches it, plus tb2.c) with Zig's clang instead of Emscripten, with
# Box2D's asserts on, for tests: TB2_WASM=<file> loads it in Node (src/shared/b2/loadNode.ts), and an assert prints
# "[tb2] BOX2D ASSERTION: ..." and traps where it fails instead of the memory going bad some seconds later (incident
# tb2-sleeping-untouch was found with it). NOT the module that ships: build.sh's is. Differences: the scalar solver
# (as the room module's build, server-rs/build.rs: the same results, a zero's sign apart), no link-time optimization,
# and no word to the page when its memory grows, so run with TB_PHYSPERF=-VIEWS (the facade then reads the memory's
# buffer at every call).
#   ZIG=<zig 0.13 binary> BOX2D_SRC=<Box2D v3.2.0 checkout> [OUT=<file>] [DEFS="-DB2_ENABLE_ASSERT"] [OPT=-O1] sh native/box2d/build-zig.sh <work folder>
# The work folder holds the patched copy and Zig's cache; nothing is written anywhere else.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=${1:?a work folder}
: "${ZIG:?ZIG=<zig binary>}" "${BOX2D_SRC:?BOX2D_SRC=<Box2D v3.2.0 checkout>}"
mkdir -p "$work/shim/emscripten"
rm -rf "$work/patched" && mkdir -p "$work/patched" && cp -R "$BOX2D_SRC/include" "$BOX2D_SRC/src" "$work/patched/"
sh "$here/patch-box2d.sh" "$work/patched"
# Emscripten's keep-alive marker as an export, and tb2.c's four calls out to the page as imports from "env"
cat > "$work/shim/emscripten/emscripten.h" <<'H'
#define EMSCRIPTEN_KEEPALIVE __attribute__((used, visibility("default")))
#define TBI(n) __attribute__((import_module("env"), import_name(#n)))
TBI(tb_js_presolve) extern int tb_js_presolve(int world, int shapeA, int shapeB);
TBI(tb_js_precont) extern int tb_js_precont(int world, int shapeA, int shapeB, float px, float py, float nx, float ny);
TBI(tb_js_ray) extern float tb_js_ray(int shape, float px, float py, float nx, float ny, float fraction);
TBI(tb_js_query) extern int tb_js_query(int shape);
H
out=${OUT:-$work/tb2-assert.wasm}
export ZIG_GLOBAL_CACHE_DIR="$work/zcache" ZIG_LOCAL_CACHE_DIR="$work/zcache"
# shellcheck disable=SC2086
"$ZIG" cc -target wasm32-wasi -mexec-model=reactor ${OPT:--O1} -g -std=gnu17 ${DEFS:--DB2_ENABLE_ASSERT} -DTB_SPEC_FAST=32.0f \
  -DB2_MAX_WORLDS=512 -DBOX2D_DISABLE_SIMD -ffp-contract=off -I "$work/patched/include" -I "$work/patched/src" -I "$work/shim" -w \
  "$work"/patched/src/*.c "$here/tb2.c" -Wl,--export-dynamic -Wl,--export=malloc -Wl,--export=free -o "$out"
ls -l "$out"
