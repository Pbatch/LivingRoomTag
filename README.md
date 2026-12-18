# Living Room Tag

An online 2-player (and solo vs. bot) hide-and-seek tag game set in a digital twin of a real living room (`5.03 × 3.08 × 2.38 m`). Players control toy-scale (~16 cm) potted-plant characters that run, jump, slide, crouch, and climb across interactive furniture.

![Living Room Tag gameplay](assets/gameplay.png)

## Gameplay

* **2-Player Online or Play vs. Bot:** Click **Play vs Bot** for a single-player match against an AI opponent, or **Challenge a friend** / **Join Room** for serverless 2-player WebRTC matches via `?room=<code>` invite links.
* **Lights-Out Tag Loop:** Each turn starts in the dark with players placed on opposite sides of the room (floor corners and elevated perches) and a 10-second hiding countdown while the chaser is blindfolded. Both players start with 60 seconds; during the chase, the chaser's clock drains (`-1s/s`) and adds to the hider's (`+1s/s`).
* **Auto-Tag & Replays:** Closing in with clear line-of-sight auto-tags the hider (blocked while shut inside a closed drawer). Every catch switches all lights on and plays a 3-second replay from the opponent's perspective before swapping roles. When the chaser's clock reaches `0s`, the hider wins.
* **Interactive Room:**
  * **Lights & Curtains:** Switch lamps, Christmas tree lights, and curtains, or jump from the sofa back to flip the wall switch for the ceiling lights.
  * **Hiding Spots:** Open and climb inside sofa and coffee-table drawers, open the slatted wooden side-table box, crouch under the coffee table, or slip into the gap behind the sofa bed.
  * **Traversal & Secrets:** Bounce off blue cushions onto the coffee table, boost straight up off striped cushions, catch ledges onto shelves, climb the Christmas tree's tiered platforms, and scoop birdseed from the coffee table to feed the pigeon for a ride to the top of the tree.

## Controls

| Key | Action |
| --- | --- |
| `WASD` | Move |
| `J` / `L` | Turn camera |
| `Space` | Jump (automatically catches low ledges) |
| `K` | Crouch |
| `Space + K` | Slide |
| `E` | Interact (lights, wall switch, curtains, drawers, wooden box, bounce cushions, birdseed, pigeon) |
| `R` | Respawn *(solo / lobby)* |
| `T` | Toggle ceiling lights *(solo / lobby)* |

## Quick Start
```bash
npm install
npm run dev        # http://localhost:5174
```

## Layout
* **`game/`**: Vite + React Three Fiber game (port `5174`).
  * `src/components/`: character controller, potted-plant characters, HUD, bot AI (`TagBot`), end-of-round replay, pigeon flight, remote players.
  * `src/tag/`: match state, clocks, spawns, and role-swap rules.
  * `src/interactions/` & `src/room/`: room interactables (lights, curtains, drawers, cushions, wooden box, birdseed, pigeon) and synced room state.
  * `src/collision/`, `src/camera/`, `src/character/`, `src/scene/`: BVH mesh collision, follow camera, pose state, and item transforms.
  * `src/multiplayer/`: serverless WebRTC P2P via `trystero` (`?room=<code>` invite links, 2-player rooms, synced room & tag state).
  * `public/`: room snapshot (`scene.json`, `models/*.glb`, `textures/`).
* **`packages/scene-shared/`** (`@render/scene-shared`): Three.js scene components (`RoomShell`, `CurtainAssembly`, `FurnitureCompartments`, `SceneItemModel`, `SceneLighting`, `useSceneManifest`) and `SceneManifest` types.
* **`assets/`**: README media (`gameplay.png`).
