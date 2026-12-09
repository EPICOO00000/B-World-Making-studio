# Bloxd Code Simulator — standalone extraction

Simulator engine v3.0.0 extracted from bloxd-mcp v5.1.0.
Original engine source files and directory structure are preserved.

## Setup

Install Node.js 18.18 or newer, then open a terminal in this folder:

```sh
npm install
npm test
```

## Commands

```sh
node bin/bloxd-sim.js lint examples/hello.js
node bin/bloxd-sim.js run examples/hello.js
node bin/bloxd-sim.js run your-world.js --mode world --ticks 20
node bin/bloxd-sim.js render examples/hello.js preview.png
```

JavaScript and TypeScript input are supported. Dependencies are downloaded by
`npm install`; node_modules is not bundled.

## Included

- `engines/simulator/sim/`: world simulation, sandbox, validator, renderer,
  GIF/PNG utilities, templates, scenarios, profiler, stress tests, orbit viewer,
  UI renderer, sound/dialogue helpers, world diff, plugins and packer.
- `engines/simulator/spec/`: bundled API specification and lookup helpers.
- `engines/simulator/types/`: Bloxd TypeScript API declarations.
- `engines/simulator/scripts/`: specification parsing/update utilities.
- `bin/bloxd-sim.js`: original standalone CLI.
- `LICENSE.MIT`: original simulator license and interoperability notice.

## Scope and limitations

This is the standalone simulator source, not the full MCP server. It does not
include the sim_* MCP registration adapter, other studios, their assets, or
the full bundle's integration tests (which require the full MCP server).
The original adapter imports other studios, so including it alone would not
produce a working standalone MCP server.

This is an offline approximation, not the actual Bloxd.io runtime.
The sandbox uses Node's node:vm; it is not a security boundary for hostile
code. Run only code you trust or use OS-level isolation.

Engine source license: MIT; see LICENSE.MIT. Bloxd.io is not affiliated with
this project. The bundled API snapshot may differ from the live game.
