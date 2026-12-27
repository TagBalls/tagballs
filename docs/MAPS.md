# Make a map

Draw it in the editor (`/editor` on tagballs.com, or `projects/map-editor`), test it with bots, and save the file. `projects/map-format` describes the format and has a checker.

A built-in map is a file in `src/shared/maps`, added to `index.ts` there.

## What makes a map good

- **More than one way.** From every place there are at least two ways on, and each costs something else: time, a spike, a gate that somebody holds.
- **No straight shot.** A ball from its spawn should not reach the other flag without a turn or a boost.
- **Bombs and boosts one can hit** quickly, from most angles, and that lead somewhere worth going.
- **No empty corners.** A nook that nobody uses goes.
- **Parts that differ,** so that a player can say where he is.
- **A way back.** Whoever loses the flag needs a chance to cut the other one off.

Then play it. Twenty games tell more than any rule.
