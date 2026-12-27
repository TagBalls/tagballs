# TagBalls

Capture the flag with rolling balls, in the browser. You speed up slowly, bounce off walls and other players, take the other team's flag and bring it home.

**What you may do:** read this code, learn from it, and build your own game or bot with the same ideas, also with AI tools. Using our code, bots or art needs our written permission first. It is source available, not open source. [More below](#what-the-licence-means).

**This is an older version**, from the middle of December 2026. Public versions always come out some time after the live game.

Play it at [tagballs.com](https://tagballs.com). This is the code behind it: the page, the website, the game server, the map editor and the bots.

## Run it

This is for trying out a change that you want to send us, or for checking a security fault. For anything else, ask us first: see [what the licence means](#what-the-licence-means).

You need Linux or macOS (on Windows: WSL), Node 22.12 or newer, git, a C compiler and [Rust](https://rustup.rs). Then:

```sh
npm ci
npm run setup    # builds the page and the game server; some minutes the first time
npm run play     # then open http://127.0.0.1:8787
```

Press Play, then "Vote bots on", and you are in a flag game with bots.

![A flag game with bots](docs/img/game.png)

The website, its data (`data/play`) and one game server run on your machine. No key or account of ours is needed. Sign-in with Google, payments, mail and voice relays stay off until you give your own.

## What is where

| Folder | What |
|---|---|
| `src/client` | the page: drawing, menus, editor, sounds |
| `src/server` | the website: accounts, groups, clans, ranked, lobby, leagues. Runs on Cloudflare Workers |
| `src/shared` | rules and data both sides use |
| `src/server/limits.json` | the numbers that hold back abuse; a few more in the code say "example value". Set your own |
| `server-rs` | the game server in Rust. The same code runs in the page, to predict your own ball |
| `room-wasm`, `brain-wasm`, `bot-rs` | the game and the bots built for the browser |
| `projects` | the map editor on its own, the replay viewer, the map format, our maps, our texture packs |
| `docs` | guides, and why things are as they are |

## How the server scales

The website runs on Cloudflare and grows by itself. Games run on ordinary Linux servers with one small Rust program; each holds many games. The website picks a server near the players that has room left. More in [docs/SERVERS.md](docs/SERVERS.md).

## Guides

- [Build a bot](docs/BOTS.md)
- [Make a map](docs/MAPS.md) or [a texture pack](projects/texture-packs/FORMAT.md)
- [How cheating is stopped](docs/CHEATING.md)
- [Big decisions, and what we decided against](docs/DECISIONS.md)

## What we hope for, and what you may do

- **Best of all: help make TagBalls better.** Tell us what feels wrong, send a fix, make a map, a texture pack or a bot. See [CONTRIBUTING.md](CONTRIBUTING.md). We read what comes in, but we decide what goes into the game, and we promise no answer and no merge.
- **You can also make your own game.** Read how we did it, take the ideas and write yours, also with AI tools. If you want to use our files themselves, ask us first.
- **It comes as it is.** It is a real game's code with rough edges. If something breaks in your copy, you mend it yourself.

## Good to know

- Left out: the looks of the running game (patterns, flairs, trails, effects, emotes, pets, seasons), its store and prices, our staff pages, our bot weights and how we train them, maps, texture packs and recordings made by others, our word lists, our real limits, how our own machines are set up, and how servers are started and stopped by themselves. A few plain looks (`src/shared/unlocksBase.ts`, `flairs.ts`, `src/client/game/plainLooks.ts`) and fourteen maps stand in, so that everything runs.
- What a page or a switch would need from the parts left out was cut with a tool, so here and there a value is always the same.
- Some Rust tests need those maps and fail here.
- If we allowed you to open a copy to the public, read [SECURITY.md](SECURITY.md) first.
- Please run no bots in public games on tagballs.com. Private games are open to them.

## What the licence means

This code is source available. It is not open source. This is the short version in plain words; the [licence text](LICENSE) is what counts.

| You want to | Allowed? |
|---|---|
| Read it and learn from it | Yes. |
| Use an idea, a method or a rule of the game | Yes. They belong to nobody. |
| Write your own game with the same ideas, also with AI tools | Yes, and it is yours, also to sell. |
| Quote a short piece in an article or a video | Yes, with our name and a link to [tagballs.com](https://tagballs.com). |
| Run it to try out a change that you want to send us | Yes. |
| Copy files or parts of them into your project | Ask us first. |
| Run it as your own game, on your computer or online | Ask us first. |
| Put our bot into your game, or train a bot or another model on ours | Ask us first. |
| Use our pictures, sounds, maps or other art | Ask us first. |
| Call yours TagBalls or use our logo | No. Pick your own name. |

An example: you read how our server predicts a ball, and write your own prediction. That is fine. You copy our file into your project. That needs our word.

To ask, write to contact@tagballs.com and say which files you would like to use and for what.

## The bot and our tools

The same rule holds for them. You may read how our bots play, and build and train your own. How we train ours is not in here. Running our bot in your game, or training on it, its answers or its games, needs our word first.

If we say yes to something, a visible credit is part of it: "Bot by TagBalls" or "Built with TagBalls", our logo and a link, where players see it. A line only in terms or on a credits page is not enough.

## Licence texts

Everything of ours: [LICENSE](LICENSE). Parts by others keep their own licences: [NOTICE.md](NOTICE.md), [CREDITS.md](CREDITS.md). The folders in `projects` came out earlier under their own licences and keep them: [projects/README.md](projects/README.md). Changes that you send to us come with the [contributor agreement](CLA.md).
