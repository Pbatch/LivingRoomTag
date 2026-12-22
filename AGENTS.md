# AGENTS.md

Shared instructions for AI coding agents working in this repository.

## Project Overview

Living Room Tag: an online 2-player (and solo vs. bot) hide-and-seek tag game set in a digital-twin living room, starring toy-scale (~16 cm) potted-plant characters.
- `game/`: TypeScript + Vite + React Three Fiber game app (`living-room-tag`, port `5174`), with P2P multiplayer in `src/multiplayer/` (`trystero`).
- `packages/scene-shared/`: Shared scene rendering components & `SceneManifest` types (`@render/scene-shared`).
- `game/public/`: Room snapshot (`scene.json`, `.glb` models, textures) exported from the separate `Render` design repo (pipeline + room editor). Treat it as imported data: layout/asset changes belong in `Render`, then get re-synced here.
- `docs/`: Read `docs/PROGRESS.md` before starting larger tasks and update it when finishing a milestone.

## Verification Commands

Run before finishing changes (from the repo root):
```bash
npm run tsc
npm run lint
npm run test
npm run build
```

## Core Conventions

- **3D Coordinate System:** Right-handed Y-up (Three.js), real-world meters, bottom-center pivots, floor at `y = 0`.
- **Scene Manifest:** `game/public/scene.json` must match the `SceneManifest` types in `packages/scene-shared/src/types/scene.ts`. Keep this package in step with the copy in the `Render` repo.
- **Asset URLs:** Wrap root-relative public asset paths in `assetUrl()` from `@render/scene-shared` so the game keeps working under a GitHub Pages subpath.
- **Dependencies:** Exact semver pins (no `^`/`~`) in every `package.json`.
- **Imports:** Keep all imports at the top of files.
- **Linting & Typing:** Strict `tsc` (`tsconfig.json` + `tsconfig.node.json`) + Biome (`--error-on-warnings`, no explicit `any`, no floating/misused promises).

## Documentation

- [docs/PROGRESS.md](docs/PROGRESS.md): Current status, completed milestones, and upcoming work.
- [docs/DECISIONS.md](docs/DECISIONS.md): Key architectural decisions and rationale.
