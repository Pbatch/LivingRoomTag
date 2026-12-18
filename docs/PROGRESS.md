# Project Progress

> Keep this file concise and up to date at the end of each meaningful work session so any model/agent can pick up cleanly.

## Current State

Game split out of the `Render` repo on 2026-12-17. `game/` plays in a 27-asset (35 placed items) snapshot of the real `5.03 × 3.08 × 2.38 m` living room.

## Completed

- [x] **Repo split (2026-12-17):** Moved `Render/explorer/` to `game/`, along with `packages/scene-shared/` and a snapshot of `Render/viewer/public/` in `game/public/`. The pipeline and room editor stay in `Render`.
- [x] **Online P2P Multiplayer (`game/src/multiplayer/`)**
  - Serverless WebRTC via `trystero@0.27.0`, shareable `?room=<code>` invite links, join-by-link/code, editable player names.
  - 20 Hz pose/animation sync with interpolation, character variant sync (`mint`/`pink`), floating name tags.
  - Shared room state via `makeState` (every switchable light, curtains, sofa and coffee-table drawers), including for late joiners.
  - Two-player rooms: a join-order handshake admits the first two players and gives the second the other character.
- [x] **Chameleon Explorer (`game/`)**
  - Toy-scale (~0.50 m) articulated humanoid with Three.js mesh raycast collision and climbable furniture.
  - Live surface camouflage (`E`) with `Solid`/`Mottled`/`Striped` patterns, freeze poses (`1`–`4`), Free-Cam inspect (`V`).

- [x] **GitHub Pages deploy (2026-12-17):** relative Vite base, `assetUrl()`/`resolveAssetUrls()` in `scene-shared` resolve root-relative asset paths against `BASE_URL`, plus a `.github/workflows/deploy-pages.yml` Actions workflow.

- [x] **Merged post-split work from `Render/explorer` (2026-12-18):** `Render/explorer` kept getting game features after the split; they now live here and `Render/explorer` is retired. Brought over: switchable lamps and a wall switch for the ceiling lights, climb-in sofa/coffee-table drawers (with shut-in vignette), trampoline cushions onto the coffee table, J/L turn and K crouch / Space+K slide controls, the 2-player room limit (`APP_ID` `…-v2`), and the newer `scene.json` (lamp lights, birdseed tub, pigeon).
- [x] **Lag-free light toggles (2026-12-18):** `ExploreSceneItem` keeps every point light mounted and switches it with intensity, so the scene's light count (compiled into every material's shader) never changes and toggles don't trigger a full shader rebuild. Shadow maps are no longer re-baked on toggle.

## Up Next

- [ ] Tag/hide-and-seek game rules: seeker/hider roles, tagging, round timer, scoring.

## Open Questions / Blockers

- None currently.
