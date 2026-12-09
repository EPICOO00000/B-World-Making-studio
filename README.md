# Blockworks — World Studio

A local-first voxel world builder built on the block catalog, textured cube rendering, instanced voxel world, terrain generation, and schematic decoding systems from EPICOO00000/Bloxd-anim-studio. Place blocks, generate seeded landscapes, upload supported schematic formats, and export your world.

## Run

Serve this folder over HTTP (ES modules require a server), for example:

```sh
python3 -m http.server 8000 --bind 0.0.0.0
```

Open `http://localhost:8000`.

## Controls

- Left click a block face to place the selected block adjacent to it.
- Right-drag to orbit; scroll to zoom.
- Blocks are deliberately place-only: there is no move or delete tool. “Clear placed blocks” clears the placed/generated scene.
- Generate seeded landscapes using the presets in Generate.
- Import JSON files shaped as `{ "blocks": [{ "x": 0, "y": 0, "z": 0, "type": "Grass" }] }` or a raw array. Export downloads this same JSON representation.

Core world and rendering modules (`lib/world.js`, `lib/assets.js`, `lib/asset-data.js`, `lib/water.js`, `lib/render-dist.js`), seeded terrain modules, and schematic readers (`lib/schematics.js`, `lib/bloxdschem.js`) are copied from [EPICOO00000/Bloxd-anim-studio](https://github.com/EPICOO00000/Bloxd-anim-studio), with imports adjusted to local vendor paths and the UI restricted to place-only building. The complete compressed public asset catalog is included in `lib/asset-data.js`. Three.js and fflate vendor licenses are retained in `vendor/`.
