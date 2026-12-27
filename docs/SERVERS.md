# How the servers scale

**Two halves.** The website (accounts, lobby, clans) runs on Cloudflare Workers with Durable Objects, small objects that each own their data. The games run on ordinary Linux servers with one Rust program, `tb-rooms`.

**One game, one room.** A room steps the game 60 times a second and decides everything. One program holds many rooms, each on one thread at a time. A server runs a few such programs, one a core, so that a fault in one takes few games with it.

**Joining.** The website picks a server near the players with room left, and gives each player a signed ticket that is good for a short time. The server checks the ticket itself. No game server reads the accounts' data.

**More servers when needed.** The servers report how full they are. In the running game the website starts another server when a region runs out of room, and removes it when it is quiet: such a server takes no new games, waits for its last one to end, and goes. That part is not in this repository. This copy plays on the servers you list in `ROOM_HOSTS`, and `src/server/fleet.ts` marks the place where yours would go.

**New versions.** A new version starts beside the old one. New games go to the new one, and the old one ends when its last game is over.

**Keys and addresses.** None are in this repository. The names of the settings are in the `Env` interface of `src/server/worker.ts`.
