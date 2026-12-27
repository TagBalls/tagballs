# Security

Found a way in, or a way to cheat? Please do not open an issue. Use "Report a vulnerability" on this repository's Security page: only we can read it. Say what you did and what happened. We name you in the fix if you like. There is no paid reward programme.

Please do not test on tagballs.com in a way that disturbs players, and do not touch accounts that are not yours. Run a copy on your own machine; the licence allows it for this.

## Before you open a copy to the public

This needs our written permission first, see [LICENSE](LICENSE).

This is an older version. The security fixes we made to the live game since then are in it, except the ones below, which are gaps of this copy:

- **Set your own numbers** in `src/server/limits.json`, `server-rs/src/guard.rs` and `server-rs/src/gametls.rs`, and where the code says "example value". The ones here are examples.
- **All your game servers share one key** (`ROOM_HOST_KEY`), and the website takes a game's result from whoever holds it. Run them only on machines you trust, and change the key when you give one up.
- **A course played in a private game** can still count after its host changed the game's settings.
- **The game of a group** is kept off the public list only while its leader has not listed it: a group with a password should not list its game.
- `npm start` runs the website on plain Node, for work at home. Behind a proxy of yours, set `TRUST_PROXY=1`, or every visitor counts as one address.
- `npm run play` is for your own machine. It makes a new key at each start and listens on 127.0.0.1 only.
