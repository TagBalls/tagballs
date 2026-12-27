/* send-prof builds only (room-eff-07; build.rs native_c adds this file when the crate's send-prof feature is on): Box2D's
   own profile of a world's last step and its sizes, for the room's step timers (sendprof.rs b2_* and n_* rows). Reads
   Box2D's internal world by its index (tb2.c makes its worlds in the first free slot, as Box2D does, so tb2's world w is
   Box2D's index w; out[0] says which bodies count it saw, compared with tb_world_counters in sim.rs). */
#include "physics_world.h"
#include "solver_set.h"
#include "box2d/collision.h"
#include <string.h>

void tb_prof_b2(int w, float *prof, int *cnt) {
  b2World *world = b2GetWorld(w);
  memcpy(prof, &world->profile, sizeof(b2Profile));
  cnt[0] = b2GetIdCount(&world->bodyIdPool);
  cnt[1] = b2GetIdCount(&world->shapeIdPool);
  cnt[2] = b2GetIdCount(&world->contactIdPool);
  int awake = world->solverSets.data[b2_awakeSet].contactSims.count;
  for (int i = 0; i < B2_GRAPH_COLOR_COUNT; i++) awake += world->constraintGraph.colors[i].contactSims.count;
  cnt[3] = awake;
  cnt[4] = b2GetIdCount(&world->islandIdPool);
  cnt[5] = world->solverSets.data[b2_staticSet].bodySims.count;
  cnt[6] = world->solverSets.data[b2_awakeSet].bodySims.count;
  cnt[7] = b2DynamicTree_GetProxyCount(&world->broadPhase.trees[b2_staticBody]);
  cnt[8] = world->simdWidth;
}
