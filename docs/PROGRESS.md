# Project Progress

> Keep this file concise and up to date at the end of each meaningful work session so any model/agent can pick up cleanly.

## Current State

Game split out of the `Render` repo on 2026-12-17. `game/` plays in a 25-asset (29 placed items) snapshot of the real `5.03 × 3.08 × 2.38 m` living room.

## Completed

- [x] **Repo split (2026-12-17):** Moved `Render/explorer/` to `game/`, along with `packages/scene-shared/` and a snapshot of `Render/viewer/public/` in `game/public/`. The pipeline and room editor stay in `Render`.
- [x] **Online P2P Multiplayer (`game/src/multiplayer/`)**
  - Serverless WebRTC via `trystero@0.27.0`, shareable `?room=<code>` invite links, join-by-link/code, editable player names.
  - 20 Hz pose/animation sync with interpolation, character variant sync (`mint`/`pink`), floating name tags.
  - Shared room state via `makeState` (Christmas tree lights, curtains, sofa drawers), including for late joiners.
- [x] **Chameleon Explorer (`game/`)**
  - Toy-scale (~0.50 m) articulated humanoid with Three.js mesh raycast collision and climbable furniture.
  - Live surface camouflage (`E`) with `Solid`/`Mottled`/`Striped` patterns, freeze poses (`1`–`4`), Free-Cam inspect (`V`).

- [x] **GitHub Pages deploy (2026-12-17):** relative Vite base, `assetUrl()`/`resolveAssetUrls()` in `scene-shared` resolve root-relative asset paths against `BASE_URL`, plus a `.github/workflows/deploy-pages.yml` Actions workflow.

## Up Next

- [ ] Tag/hide-and-seek game rules: seeker/hider roles, tagging, round timer, scoring.

## Open Questions / Blockers

- None currently.
