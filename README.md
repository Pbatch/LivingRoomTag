# Living Room Tag

An online multiplayer camouflage/tag game set in a digital twin of a real living room. Players control a toy-scale (~0.5 m) chameleon humanoid that climbs furniture, freezes in poses, and camouflages against surfaces.

Split out of the `Render` repo, which keeps the design work: the Python/Modal reconstruction pipeline and the room editor (`viewer/`). This repo contains only the game.

## Layout
* **`game/`**: Vite + React Three Fiber game (port `5174`).
  * `src/components/`: chameleon controller, camouflage, HUD, remote players.
  * `src/multiplayer/`: serverless WebRTC P2P via `trystero` (`?room=<code>` invite links).
  * `public/`: room snapshot (`scene.json`, `models/*.glb`, `textures/`) exported from the Render design repo.
* **`packages/scene-shared/`** (`@render/scene-shared`): Three.js scene components (`RoomShell`, `CurtainAssembly`, `SceneItemModel`, `SceneLighting`, `useSceneManifest`) and `SceneManifest` types.

## Quick Start
```bash
npm install
npm run dev        # http://localhost:5174
```

## Controls
Move & jump to climb furniture · `E` camouflage (`Solid` / `Mottled` / `Striped`) · `1`–`4` freeze poses · `V` free-cam inspect.

## Updating the Room
The room is a static snapshot. After changing the layout or assets in the Render repo, re-sync:
```bash
rsync -a --exclude '*.ply' ../Render/viewer/public/ game/public/
```
If the `SceneManifest` schema changed, copy `packages/scene-shared/` across too.

## Deploy (GitHub Pages)
`.github/workflows/deploy-pages.yml` builds the game and publishes `game/dist` on every push to `main`. The build uses a relative base (`base: './'`), and asset paths in `scene.json` are resolved at runtime with `assetUrl()` from `@render/scene-shared`, so it works at `https://<user>.github.io/<repo>/` without editing `scene.json`. One-time setup: push the repo to GitHub, then set **Settings → Pages → Source: GitHub Actions**.

When adding new hardcoded asset paths in code, wrap them in `assetUrl('/textures/...')` instead of using bare `/...` paths.

## Multiplayer TURN relay
Players connect peer-to-peer over WebRTC. On some networks (mobile data/CGNAT, strict office or school firewalls) a direct link is impossible and traffic must go through a TURN relay. Configure one with build-time env vars:

| Env var (local `game/.env.local`) | GitHub Actions secret |
| --- | --- |
| `VITE_TURN_URLS` (comma-separated `turn:`/`turns:` URLs) | `TURN_URLS` |
| `VITE_TURN_USERNAME` | `TURN_USERNAME` |
| `VITE_TURN_CREDENTIAL` | `TURN_CREDENTIAL` |

These values end up in the public JS bundle, so use a TURN plan with a usage cap (e.g. Metered's free tier). Without them the game still works whenever a direct connection is possible.

## Checks
```bash
npm run tsc
npm run lint
npm run build
```
