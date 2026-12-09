# Blockworks — World Studio

A local-first voxel world builder inspired by the block rendering and procedural terrain workflow in Bloxd Anim Studio. Build by placing new blocks, generate seeded landscapes, upload JSON schematics, and export your world.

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

The procedural terrain generator, noise helpers, and biome/terrain palette are adapted from [EPICOO00000/Bloxd-anim-studio](https://github.com/EPICOO00000/Bloxd-anim-studio) (`lib/terrain-gen.js`, `lib/terrain-brush.js`, and `lib/noise.js`). The renderer uses a compact local palette adapter and creates pixel-style block textures at runtime rather than importing that project's full asset catalog. Three.js is included under `vendor/` and its MIT license is included as `vendor/LICENSE-three.txt`.
