# The catalog index

A catalog is one JSON file that lists maps, so that an editor or a game can show them without opening every file. It is a new proposal, version 1.

```json
{ "version": 1, "maps": [ {
  "id": "far-corners", "name": "Far Corners", "author": "Anonymous", "license": "CC-BY-4.0",
  "mode": "neutral flag", "width": 51, "height": 31,
  "png": "maps/far-corners.png", "json": "maps/far-corners.json",
  "sha256": "the checksum of the picture followed by the JSON file"
} ] }
```

- `author` and `license` are always there. If you do not know them, write `unknown`.
- `png` and `json` are paths beside the index. List a map this way only when its licence or its maker allows copies.
- For all other maps, leave them out and give `source`, the address of the map's own page. Link to the maker's page instead of copying the map.
- `basedOn` names the map a changed copy came from.

`node tools/make-index.mjs <folder> <licence>` writes an index for a folder of maps. `schema/catalog.schema.json` holds the rules.
