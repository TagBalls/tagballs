# Flag maps

Fourteen original maps for the classic flag game, free to play, change and share. Each one is a PNG picture and a JSON file in `maps/`.

## For players

Open a map in any editor that reads the PNG and JSON pair: choose both files with the same name. From there you can test it or start a game with it, as with your own maps.

| Map | Kind | Size |
|---|---|---|
| Broken Ring | two flags | 43 by 25 |
| Carpet Run | two flags | 46 by 24 |
| Cellar Door | two flags | 40 by 26 |
| Far Corners | neutral flag | 51 by 31 |
| Fishhook | neutral flag | 55 by 29 |
| Low Moon | neutral flag | 43 by 41 |
| Merry Go Round | neutral flag | 47 by 27 |
| Middleman | two flags | 45 by 25 |
| Millstones | two flags | 36 by 24 |
| Pinwheel | two flags | 45 by 45 |
| Ringed Planet | two flags | 45 by 45 |
| Skipping Stone | two flags | 47 by 24 |
| Split Rail | two flags | 44 by 26 |
| Two Drops | two flags | 35 by 35 |

## For developers

`index.json` lists all maps with name, maker, size, kind and checksum. This reads one:

```python
import json
from PIL import Image
entry = json.load(open('index.json'))['maps'][0]
picture, data = Image.open(entry['png']), json.load(open(entry['json']))
print(entry['name'], picture.size, len(data['portals']), 'portals')
```

## Licence

[CC BY 4.0](LICENSE). You may copy and change the maps, also for money, when you name the maker and say what you changed. The maker is shown as Anonymous. An example: "Far Corners by Anonymous, CC BY 4.0, boosts moved".

The maps were drawn for this collection. Please add only maps you made yourself. This is an unofficial fan project.
