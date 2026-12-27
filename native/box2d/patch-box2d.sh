#!/bin/sh
# Patches a copy of Box2D v3.2.0 (argument: the folder holding include/ and src/) for tb2: a per-shape speculative
# distance, rigid walls, tb2's hooks between a step's collision and its solve (recolor, integrate), no clock, and a
# body moved by SetTransform enlarging its proxy in place (each explained where it's done below). A shape whose surface material id has bit 1 set (tb2.c tb_shape_set_fast:
# players' balls) looks TB_SPEC_FAST linear slops ahead, for its bounding box and its contacts' manifolds; every other shape, and every
# pair without one, keeps Box2D's own 4. Single-threaded only (tb2 runs one worker): the manifold's distance is a
# global set around each contact update. Each substitution is checked, so a Box2D upgrade fails loudly here.
set -eu
d=$1
sub() { # file, perl substitution, expected count
  n=$(perl -0 -ne "\$c = () = /$4/g; print \$c" "$d/$1")
  [ "$n" = "$3" ] || { echo "patch-box2d: $1: expected $3 of /$4/, found $n" >&2; exit 1; }
  perl -0 -pi -e "$2" "$d/$1"
}
sub include/box2d/constants.h 's/#define B2_SPECULATIVE_DISTANCE \( 4\.0f \* B2_LINEAR_SLOP \)/extern float b2_tbSpecScale;\n#define B2_SPECULATIVE_DISTANCE ( b2_tbSpecScale * B2_LINEAR_SLOP )\n#define TB_SPEC_OF( s ) ( ( ( ( s )->material.userMaterialId & 1 ) ? TB_SPEC_FAST : 4.0f ) * B2_LINEAR_SLOP )/' 1 '#define B2_SPECULATIVE_DISTANCE \( 4\.0f \* B2_LINEAR_SLOP \)'
sub src/contact.c 's/(\tb2LocalManifold local = fcn\( shapeA, shapeB, relativeTransform, &contactSim->cache \);)/\tb2_tbSpecScale = ( ( shapeA->material.userMaterialId | shapeB->material.userMaterialId ) & 1 ) ? TB_SPEC_FAST : 4.0f;\n$1\n\tb2_tbSpecScale = 4.0f;/' 1 'b2LocalManifold local = fcn\( shapeA, shapeB, relativeTransform, &contactSim->cache \);'
printf '\nfloat b2_tbSpecScale = 4.0f;\n' >> "$d/src/contact.c"
sub src/shape.c 's/b2ComputeFatShapeAABB\( shape, transform, speculativeDistance \)/b2ComputeFatShapeAABB( shape, transform, TB_SPEC_OF( shape ) )/' 1 'b2ComputeFatShapeAABB\( shape, transform, speculativeDistance \)'
sub src/body.c 's/b2ComputeFatShapeAABB\( shape, transform, speculativeDistance \)/b2ComputeFatShapeAABB( shape, transform, TB_SPEC_OF( shape ) )/' 1 'b2ComputeFatShapeAABB\( shape, transform, speculativeDistance \)'
sub src/solver.c 's/b2ComputeFatShapeAABB\( shape, transform, speculativeDistance \)/b2ComputeFatShapeAABB( shape, transform, TB_SPEC_OF( shape ) )/' 1 'b2ComputeFatShapeAABB\( shape, transform, speculativeDistance \)'
sub src/solver.c 's/b2ComputeFatShapeAABB\( shape, fastBodySim->transform, speculativeDistance \)/b2ComputeFatShapeAABB( shape, fastBodySim->transform, TB_SPEC_OF( shape ) )/' 1 'b2ComputeFatShapeAABB\( shape, fastBodySim->transform, speculativeDistance \)'
# A fast body (one that moves more than about half its size in a step) that hits nothing keeps a tight bounding box
# for the next step's broad phase, without the speculative distance every other path adds, so the next step can miss
# a contact a moment from touching that the same body put there by setTransform would have (prediction put back at the
# server's position landed on a floor the server's Box only met by its continuous pass, a tick apart). Give it the
# same fat box as the other paths.
sub src/solver.c 's/\t\tfastShape->aabb = box2;/\t\tfastShape->aabb = b2OffsetAABB( b2ComputeFatShapeAABB( fastShape, b2MakeWorldTransform( xf2 ), TB_SPEC_OF( fastShape ) ), base );/' 1 '\t\tfastShape->aabb = box2;'
# Rigid walls: a contact that tb2's pre-solve marks (TB_SIM_RIGID in its simFlags: a player's ball, puck or prop
# against a static body) is solved with a softness of its own (b2_tbRigidZeta per world, tb2.c
# tb_world_set_rigid_damping), as stiff as planck's walls; every other contact keeps Box2D's (the pit's stack).
sub include/box2d/constants.h 's/(#ifndef B2_MAX_WORLDS\n)/#define TB_SIM_RIGID 0x40000000u\n\n$1/' 1 '#ifndef B2_MAX_WORLDS\n'
sub src/solver.h 's/(\tb2Softness staticSoftness;\n)/$1\tb2Softness tbRigidSoftness;\n/' 1 '\tb2Softness staticSoftness;\n'
sub src/physics_world.c 's/(\tcontext\.staticSoftness = b2MakeSoft\( 2\.0f \* contactHertz, world->contactDampingRatio, context\.h \);\n)/$1\tcontext.tbRigidSoftness = b2MakeSoft( 2.0f * contactHertz, b2_tbRigidZeta[world->worldId], context.h );\n/' 1 'context\.staticSoftness = b2MakeSoft\( 2\.0f \* contactHertz, world->contactDampingRatio, context\.h \);\n'
sub src/physics_world.c 's/(#include "physics_world\.h"\n)/$1\nextern float b2_tbRigidZeta[B2_MAX_WORLDS];\n/' 1 '#include "physics_world\.h"\n'
printf '\nfloat b2_tbRigidZeta[B2_MAX_WORLDS];\n' >> "$d/src/physics_world.c"
sub src/contact_solver.c 's/constraint->softness = staticSoftness;/constraint->softness = ( contactSim->simFlags & TB_SIM_RIGID ) ? context->tbRigidSoftness : staticSoftness;/' 1 'constraint->softness = staticSoftness;'
sub src/contact_solver_wide.inl 's/(\tint indexB\[B2_SIMD_WIDTH\];\n)/$1\t\/\/ tb2: 0 in a lane solved with the rigid softness, else 1 (read as a mask like indexA)\n\tint tbSoft[B2_SIMD_WIDTH];\n/' 1 '\tint indexB\[B2_SIMD_WIDTH\];\n'
sub src/contact_solver_wide.inl 's/(\t+)(cw->indexB\[laneIndex\] = b2DecodeAwakeIndex\( c->encodedBodySimB \) \+ 1;\n)/$1$2$1cw->tbSoft[laneIndex] = ( c->simFlags & TB_SIM_RIGID ) ? 0 : 1;\n/' 1 'cw->indexB\[laneIndex\] = b2DecodeAwakeIndex\( c->encodedBodySimB \) \+ 1;\n'
sub src/contact_solver_wide.inl 's/(\t+)(contactLanes\[laneIndex\] = &b2_zeroContactSim;\n)/$1$2$1cw->tbSoft[laneIndex] = 1;\n/' 1 'contactLanes\[laneIndex\] = &b2_zeroContactSim;\n'
sub src/contact_solver_wide.inl 's/(\tb2FloatW staticImpulseScale = b2SplatW\( context->staticSoftness\.impulseScale \);\n)/$1\tb2FloatW tbRigidBiasRate = b2SplatW( context->tbRigidSoftness.massScale * context->tbRigidSoftness.biasRate );\n\tb2FloatW tbRigidMassScale = b2SplatW( context->tbRigidSoftness.massScale );\n\tb2FloatW tbRigidImpulseScale = b2SplatW( context->tbRigidSoftness.impulseScale );\n/' 1 '\tb2FloatW staticImpulseScale = b2SplatW\( context->staticSoftness\.impulseScale \);\n'
sub src/contact_solver_wide.inl 's/(\t\tb2FloatW impulseScale = b2BlendW\( dynamicImpulseScale, staticImpulseScale, softMask \);\n)/$1\t\tb2FloatW tbRigid = b2SoftMaskW( c->tbSoft, c->tbSoft );\n\t\tbiasRate = b2BlendW( biasRate, tbRigidBiasRate, tbRigid );\n\t\tmassScale = b2BlendW( massScale, tbRigidMassScale, tbRigid );\n\t\timpulseScale = b2BlendW( impulseScale, tbRigidImpulseScale, tbRigid );\n/' 1 '\t\tb2FloatW impulseScale = b2BlendW\( dynamicImpulseScale, staticImpulseScale, softMask \);\n'
# tb2.c b2_tbRecolor (world flag 4): after each step's collision, the touching contacts are recolored in an order taken
# from the state alone, so a world put back to a snapshot solves it as the server's did.
sub src/physics_world.c 's/(#include "physics_world.h"\n)/$1void b2_tbRecolor( b2World* world );\n/' 1 '#include "physics_world.h"\n'
sub src/physics_world.c 's/(\t\tb2Collide\( &context \);\n)/$1\t\tb2_tbRecolor( world );\n/' 1 '\t\tb2Collide\( &context \);\n'
# No clock. Box2D reads it only for its own step profile (b2World_GetProfile), which tb2 never asks for, about 40 times a
# step; in wasm each read is a call out to JS through WASI's clock_time_get (19 ms a second at 10x CPU in the browser on
# Lab: Layers). The tick counter reads nothing, so the wasm imports no clock at all; the game's own tick timing
# (ops tickParts) is JS's.
sub src/timer.c 's/uint64_t b2GetTicks\( void \)\n\{\n\tstruct timespec ts;\n\tclock_gettime\( CLOCK_MONOTONIC, &ts \);\n\treturn ts\.tv_sec \* 1000000000LL \+ ts\.tv_nsec;\n\}/uint64_t b2GetTicks( void )\n{\n\t\/\/ tb2 (patch-box2d.sh): no clock; Box2D reads it only for its own profile\n\treturn 0;\n}/' 1 'clock_gettime\( CLOCK_MONOTONIC, &ts \);\n\treturn ts\.tv_sec \* 1000000000LL \+ ts\.tv_nsec;'
# Nor a yield: Emscripten's sched_yield reads the clock too (emscripten_get_now), and tb2 runs one worker, so the
# solver's spin on other workers never has anyone to wait for. (The Linux and Apple branches both; the Apple one isn't
# built.)
sub src/timer.c 's/void b2Yield\( void \)\n\{\n\tsched_yield\(\);\n\}/void b2Yield( void )\n{\n\t\/\/ tb2 (patch-box2d.sh): one worker, nothing to yield to; sched_yield would read the clock\n}/g' 2 'void b2Yield\( void \)\n\{\n\tsched_yield\(\);\n\}'
# Moving a body (b2Body_SetTransform: prediction putting every body back each snapshot, the pit's and the movers' snaps
# to the wire) re-inserted each of its shapes into the broad-phase tree (b2RemoveLeaf + b2InsertLeaf: 15% of a
# prediction tick on lab-big). Now, like the solver for a body that moved in a step, it enlarges the leaf in place and
# marks the path to the root moved; the next step's tree rebuild tidies the moved paths as it does for every moving
# body. The tree stays valid for queries in between (the ancestors are enlarged). Static bodies keep the re-insert: the
# static tree isn't rebuilt each step. The pairs found are the same (fat-box overlaps are geometry); only the order
# the tree yields them can differ, which the state-ordered recolor (b2_tbRecolor) and the facade already don't depend on.
sub src/body.c 's/\t\t\t\tb2BroadPhase_MoveProxy\( broadPhase, shape->proxyKey, fatAABB \);/\t\t\t\tif ( B2_PROXY_TYPE( shape->proxyKey ) == b2_staticBody ) b2BroadPhase_MoveProxy( broadPhase, shape->proxyKey, fatAABB );\n\t\t\t\telse b2DynamicTree_EnlargeProxy( broadPhase->trees + B2_PROXY_TYPE( shape->proxyKey ), B2_PROXY_ID( shape->proxyKey ), fatAABB );/' 1 '\t\t\t\tb2BroadPhase_MoveProxy\( broadPhase, shape->proxyKey, fatAABB \);'
# tb2.c b2_tbIntegrate (world flag 2): planck's once-a-step gravity and damping, applied between the step's collision
# and its solve (next to the recolor), so a pile the collision just woke gets the step's gravity like one that was awake.
sub src/physics_world.c 's/(void b2_tbRecolor\( b2World\* world \);\n)/$1void b2_tbIntegrate( b2World* world, float dt );\n/' 1 'void b2_tbRecolor\( b2World\* world \);\n'
sub src/physics_world.c 's/(\t\tb2_tbRecolor\( world \);\n)/$1\t\tb2_tbIntegrate( world, timeStep );\n/' 1 '\t\tb2_tbRecolor\( world \);\n'
# One manifold point (tb2, onepoint.patch, a diff against src/contact_solver_wide.inl as patched above): a wide
# constraint whose lanes all have one manifold point (every circle's contact: the pit's balls, the players' balls on
# walls and each other) skips the second point's math in the warm start, push and solve. Its masses and impulses are
# zero, so its terms add nothing: the same impulses to the bit, a zero's sign apart, for about half that work.
patch -s -p1 -d "$d" < "$(dirname "$0")/onepoint.patch"
