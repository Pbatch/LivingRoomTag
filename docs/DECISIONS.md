# Architectural Decisions

Short log of key technical choices so future sessions preserve invariants instead of re-litigating them.

## 1. Game Separated from Design Work
- **Decision:** The game lives in its own repo (`LivingRoomTag`). Room reconstruction (Python/Modal pipeline) and the layout editor stay in `Render`. The game consumes a static snapshot of the room (`game/public/`) and a copy of `@render/scene-shared`.
- **Why:** Keeps the game lightweight (no 27 GB pipeline/model environment, no editor) and lets gameplay move independently of asset work.

## 2. Compositional Scene Manifest (`scene.json`)
- **Decision:** The room is composed from individual `.glb` assets placed by `scene.json` (Y-up, meters, bottom-center pivots), rendered by shared components in `packages/scene-shared/`.
- **Why:** Individual objects can be interactive (drawers, lights, curtains) and climbable, and new room snapshots drop in without code changes.

## 3. Serverless P2P Multiplayer (`trystero`)
- **Decision:** Use WebRTC peer-to-peer via `trystero` with public signalling, and no game server.
- **Why:** No backend to host. Invite links (`?room=<code>`) are enough for small friend groups.

## 4. Tooling & Static Analysis
- Strict `tsc` + `@biomejs/biome` (`--error-on-warnings`, strict `noExplicitAny`, `noFloatingPromises`, `noMisusedPromises`) gated in `npm run build`.
