# Blockworks — World Studio

A local-first voxel world builder built on the block catalog, textured cube rendering, instanced voxel world, terrain generation, and schematic decoding systems from EPICOO00000/Bloxd-anim-studio. Place blocks, generate seeded landscapes, upload supported schematic formats, and export your world.

## Run

Serve this folder over HTTP (ES modules require a server), for example:

```sh
python3 -m http.server 8000 --bind 0.0.0.0
```

Open `http://localhost:8000`.

## Bloxd code preview

Open **Code** and enter supported Bloxd API block calls such as `api.setBlock(0, 0, 0, "Stone")`, `api.setBlock([1, 0, 0], "Dirt")`, or `api.setBlockRect([0, 0, 0], [2, 0, 0], "Stone")`. Literal `console.log(...)` and `api.log(...)` messages are shown with a per-action log. The bundled simulator linter validates the code and its BloxdWorld model records each simulated block edit.

For safety, editor code is **not executed as arbitrary JavaScript**: only literal `setBlock` / `setBlockRect` calls and literal logging calls are interpreted; other API calls are logged as skipped. Each run is capped at 5,000 changed cells and coordinates within ±512. This is a local approximation, not Bloxd.io itself. The bundled simulator source is under `engines/simulator/` under its MIT license.

## Controls

- Left click a block face to place the selected block adjacent to it.
- Right-drag to orbit; scroll to zoom.
- Blocks are deliberately place-only: there is no move or delete tool. “Clear placed blocks” clears the placed/generated scene.
- Generate seeded landscapes using the presets in Generate.
- Import JSON files shaped as `{ "blocks": [{ "x": 0, "y": 0, "z": 0, "type": "Grass" }] }` or a raw array. Export downloads this same JSON representation.

Core world and rendering modules (`lib/world.js`, `lib/assets.js`, `lib/asset-data.js`, `lib/water.js`, `lib/render-dist.js`), seeded terrain modules, and schematic readers (`lib/schematics.js`, `lib/bloxdschem.js`) are copied from [EPICOO00000/Bloxd-anim-studio](https://github.com/EPICOO00000/Bloxd-anim-studio), with imports adjusted to local vendor paths and the UI restricted to place-only building. The complete compressed public asset catalog is included in `lib/asset-data.js`. Three.js and fflate vendor licenses are retained in `vendor/`.
