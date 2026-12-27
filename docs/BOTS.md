# Build a bot

The game's own bots are in `bot-rs` and `server-rs/src/brain_rs`: they read the map, plan a way and play by rules, with the same keys as a person. Change them, run `npm run setup` and play against them. A bot of your own can join a private game as a player does: it sends keys and gets the state (`src/shared/protocol.ts`).

Please keep bots out of public games on tagballs.com.
