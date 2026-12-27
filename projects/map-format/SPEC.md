# The map format

A map is two files with the same name: `name.png` and `name.json`. This is a description of the files players already use, written down so that other tools can read and write them. It is not an official document of any game.

## The picture

One pixel is one tile. The color says which piece stands there. Colors must be exact: save as PNG, without smoothing and without a color profile. This library reads a color a few steps off as the nearest piece and tells you.

| Piece | Red, green, blue | Character here |
|---|---|---|
| Floor | 212, 212, 212 | `.` |
| Wall | 120, 120, 120 | `#` |
| Slanted wall, solid at the top left | 64, 128, 80 | `7` |
| Slanted wall, solid at the top right | 64, 80, 128 | `9` |
| Slanted wall, solid at the bottom right | 128, 64, 112 | `3` |
| Slanted wall, solid at the bottom left | 128, 112, 64 | `1` |
| Empty space | 0, 0, 0 | a space |
| Floor, as some tools write it | 255, 255, 255 | `,` |
| Red flag | 255, 0, 0 | `R` |
| Blue flag | 0, 0, 255 | `B` |
| Neutral flag | 128, 128, 0 | `Y` |
| Red potato flag | 255, 128, 128 | `S` |
| Blue potato flag | 128, 128, 255 | `T` |
| Neutral potato flag | 101, 101, 0 | `U` |
| Red end zone | 185, 0, 0 | `[` |
| Blue end zone | 25, 0, 148 | `]` |
| Red spawn tile | 155, 0, 0 | `r` |
| Blue spawn tile | 0, 0, 155 | `b` |
| Boost | 255, 255, 0 | `o` |
| Red boost | 255, 115, 115 | `m` |
| Blue boost | 115, 115, 255 | `n` |
| Portal | 202, 192, 0 | `p` |
| Red portal | 204, 51, 0 | `u` |
| Blue portal | 0, 102, 204 | `v` |
| Power-up | 0, 255, 0 | `%` |
| Spike | 55, 55, 55 | `*` |
| Bomb | 255, 128, 0 | `@` |
| Gravity well | 32, 32, 32 | `G` |
| Button | 185, 122, 87 | `x` |
| Gate | 0, 117, 0 | `g` |
| Red team tile | 220, 186, 186 | `(` |
| Blue team tile | 187, 184, 221 | `)` |
| Yellow team tile | 220, 220, 186 | `±` |

The character is only used by this library, for maps written as text. It is not in the files.

## The JSON file

Tiles are written as `"x,y"`, counted from 0 at the top left. All parts may be missing.

- `info`: `name`, `author` and `gameMode`.
- `switches`: one entry a button. `toggle` lists what the button works: `{ "pos": { "x": 4, "y": 7 } }` is a gate or a bomb.
- `fields`: one entry a gate tile. `defaultState` is `off` (open), `on` (stops everyone), `red` or `blue` (only that team passes).
- `portals`: one entry a portal. `destination` is the tile it leads to. `cooldown` is in milliseconds. A portal without a destination is only an exit.
- `spawnPoints`: `red` and `blue`, each a list of `{ "x", "y", "radius", "weight" }`. A ball starts somewhere clear inside the circle.
- `marsballs`: a list of places for the big neutral ball.

A program that saves a map should keep every key it does not know. `schema/map.schema.json` holds the same rules for a program to check.
