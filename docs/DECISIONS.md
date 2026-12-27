# Big decisions, and what we decided against

Why the game is as it is. If you want to suggest or build something, look here first. A decision can change; then the old line stays and says so. The game's first version is of November 2026. The code here is of the middle of December, so what is dated later in December is in the live game and not, or not fully, in this copy.

## Big decisions

**How it plays**
1. **One game, written once (November and December 2026).** The rules existed in TypeScript and were moved to Rust. The same Rust code now runs on the servers and in your browser, so the guess and the truth come from the same place.
2. **One physics engine for everything (December 2026).** Two engines side by side meant two feels and double the work. Everything goes to one 3D engine, seen from above. The old 2D engine stays only as a yardstick.
3. **The classic feel comes first (December 2026).** The 3D engine has to roll, bounce and tag like the classic game. Where an engine's own way felt different, we wrote our own part and measured it.
4. **Two kinds of gravity (December 2026).** Our own, and a classic one that has to match the old game. Neither may change the other.
5. **Super boosts work as in the classic game, on every map (December 2026).**
6. **Jump: hold to float, tap for a short hop (December 2026).** Four ways were tried in play. This one kept your speed and was the most fun.
7. **Your keys act at once up to about 200 ms of delay (December 2026).** Above that the older, calmer way is used. It replaced the calm way as the default after a month.
8. **A fun mode is a layer, not an island (December 2026).** Tanks, a puck or zombies have to work on any map and with others. A mix may be a bit worse; it is not refused.
9. **A mode is done when people can play it together (December 2026).** Alone against bots it is a preview, and we say so.
10. **Every game needs a loop (December 2026).** A goal you see in five seconds, a choice every few seconds, a risk, an end, and a reason to press Again.
11. **At least 50 pictures a second (December 2026).** Looks that cost more than that go.

**People and bots**

12. **Bots fill empty seats and are always marked as bots (November 2026).** They are never counted as players.
13. **No invented players, numbers or activity (November 2026).** A quiet hour looks quiet.
14. **Bots with human limits (November and December 2026).** The learned bots get a delay and limits like a person's. A bot that wins by reaction alone teaches nobody anything.
15. **Warm-up before every Casual game (December 2026).** Nobody should lose a flag while the page is loading.
16. **Playing alone on any map stays a full choice (December 2026)**, beside Casual, Ranked and Private.
17. **Private games change rules by agreement (December 2026).** Someone proposes, everyone in the room agrees.

**Behind the scenes**

18. **Launch early, mend quickly (December 2026).** A fault in the game may go out and is mended in the next release. Money, sign-in and stored data are the exception: those are checked first.

## What we decided not to do, and why

| Not this | Since | Why |
|---|---|---|
| Paying to win | November 2026 | It ruins the game for those who do not pay |
| Made-up player numbers or reviews | November 2026 | It is a lie, and people notice |
| Two physics engines in one game | December 2026 | See 2 |
| Copying the classic game's pictures or its earned badges | December 2026 | The reasons to earn one may be alike; the drawings are our own |
| Bots in public games that act as people | December 2026 | Private games are open to bots |
