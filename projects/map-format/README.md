# Flag map format

Read, write and check the maps of the classic flag game. A map is a small PNG picture, one pixel a tile, and a JSON file with the buttons, gates, portals and starting places.

## For players and map makers

You need [Node](https://nodejs.org) 20 or newer. Download this folder, open a terminal in it and run:

    node tools/check.mjs examples/four-gates.png

It draws the map as text and lists faults, for example a portal that leads nowhere or a hole in the outer wall. Put your own file in place of the example. The JSON file must have the same name and lie beside the picture.

## For developers

The code has no dependencies and also works in a browser.

```js
import { readMap, writeMap, check } from './src/index.mjs';
const map = await readMap(pngBytes, jsonText);
map.tiles;            // one character a tile, row by row
check(map);           // [{ level: 'bad', text: 'A portal leads nowhere.', at: [[4, 7]] }]
const { png, json } = await writeMap(map);
```

- [SPEC.md](SPEC.md) describes both files, with every color.
- [CATALOG.md](CATALOG.md) describes an index file for a collection of maps.
- `npm test` runs the tests.

What it does not do: it does not draw pretty pictures of maps and it does not judge whether a map is fun. Slanted walls count as closed when it looks for ways through.

## Licence

MIT, see [LICENSE](LICENSE). The example map is under the same licence. This is an unofficial fan project.
