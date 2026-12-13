# CS405 Project 2: Space Racer

Nuray Ağca, 32574
CS405 Introduction to Computer Graphics, Fall 2026

GitHub repository: https://github.com/nurayagca/cs405-p2-space-racer (private)

In this game you fly a spaceship from the start point to a blue planet. There are asteroids on the way.
You can shoot them with the lasers (each one is worth one point) or fly around them. If an asteroid hits
you, you lose one of your three lives. You win if you reach the planet with at least one life left.

## How to run

I built the game on top of the Week 9 race game code, so three.js r187 is already inside the `vendor/`
folder. You don't need `npm install` or an internet connection. The only thing needed is a local server,
because the browser doesn't load ES modules from `file://`.

```
cd CS405_P2_32574
python serve.py        (on Windows: py serve.py)
```

Then open http://localhost:8000 in Chrome or Edge (WebGPU).

`serve.py` is basically `python -m http.server 8000`. I added it because on some Windows computers the
normal Python server sends `.js` files as `text/plain`, and then the modules don't load. `python -m http.server 8000`
or `npx serve` should also work on other machines.

The small text at the bottom left shows the fps and how many render passes run in each frame.

## Controls

| Key | What it does |
|---|---|
| Arrow keys | steer left, right, up and down |
| W / S | speed up / slow down (between 26 and 70 m/s, the ship never stops) |
| Space (hold) | fire the lasers (max 6.25 shots per second, the two guns take turns) |
| C | switch between chase view and cockpit view (the camera moves along a Bézier curve) |
| P | pause and continue |
| G | God mode. The game freezes and you get a free camera: drag the mouse to look around, W A S D to move, Q / E to go down / up, Shift to go faster, mouse wheel to move forward. Press G again and the camera flies back on a Bézier curve, then the game continues |
| R | restart (no page reload) |
| Enter | start the game on the start screen, or skip the intro |

There is a URL option I added for the demo: `?noseamfix` shows the planet without the seam fix (T2),
so the difference can be seen.

## Files

| File | What is inside |
|---|---|
| `index.html` | the page, the import map that points `three` to `vendor/`, HUD styles |
| `src/main.js` | renderer, scene, sky, star, lights and shadows, planet, radar, post-processing, game states, keyboard input, HUD and the main loop |
| `src/bezier.js` | my cubic Bézier code: de Casteljau, the derivative, Hermite to Bézier, piecewise C¹ paths and the follower used by the chase camera |
| `src/cameras.js` | all camera movement: intro, chase, cockpit, the view switch, God mode and the flight back |
| `src/ship.js` | the ship's scene graph, its materials and the animated parts |
| `src/asteroids.js` | the asteroid field: rock shape, one `InstancedMesh`, the per-instance attribute, tumbling and drifting |
| `src/effects.js` | laser bolts and their hit test, explosions (flash sprite and debris particles) |
| `src/collide.js` | sphere–sphere and segment–sphere collision tests |
| `src/textures.js` | loading textures (colour vs. data), mipmaps, `sphUV` and the seam fix `wrapped()` |
| `tools/make_textures.py` | the Python script that makes all the textures in `assets/textures/` (numpy + Pillow) |
| `serve.py` | small local server (see "How to run") |
| `report.pdf`, `screenshots/` | the report and some screenshots |

## Technique table

| ID | Technique | Where in the code | Where you can see it |
|---|---|---|---|
| G1 | ship always moves forward, steering, min/max speed | `main.js` `updatePlaying()` | the whole game, speed is on the HUD |
| G2 | planet visible from the start, win when inside 1.5 × its radius | `main.js` planet part and the win check in `updatePlaying()` | the planet is ahead from the start screen on; "PLANET REACHED" screen |
| G3 | 70 asteroids, different sizes and shapes, all tumbling, about half of them drifting | `asteroids.js` `AsteroidField.reset()` and `update()` | along the route |
| G4 | laser bolts with a fire rate; a hit destroys the asteroid, shows an explosion and gives +1 | `effects.js` `Lasers.tryFire()`, `Lasers.update()`; hit callback in `main.js` | hold Space |
| G5 | 3 lives, bounding spheres, 2 seconds of blinking after a hit | `main.js` `updatePlaying()`, `collide.js` `spheresOverlap()` | fly into a rock: red flash, the ship blinks, one heart turns grey |
| G6–G7 | HUD with score, lives, distance, speed and time | `main.js` `updateHud()` | top left |
| G8 | start, intro, playing, paused, God mode, game over, win, restart | `main.js` `G.state`, `showScreen()` and the key handler | Enter, P, G, R |
| T1 | UV-mapped textures; colour maps in sRGB, data maps linear | `textures.js` `colourTexture()` and `dataTexture()`; hull material in `ship.js`; asteroid material | ship hull (panels, stripes, "CS405" text) and asteroids |
| T2 | spherical mapping on the planet computed in TSL from the object-space position, with the seam fixed | `main.js` planet part (`sphUV(positionGeometry.normalize())`, `wrapped()`), `textures.js` | the planet (compare with `?noseamfix`) |
| T3 | sky sphere with stars, a galaxy band, nebulae and the star | `main.js` sky part | all around |
| T4 | normal maps | `ship.js` `hullMat.normalMap` (panel lines and rivets), `asteroids.js` `normalNode = normalMap(...)` (craters) | craters on the rocks, panel lines on the ship |
| T5 | mipmaps (and anisotropic filtering) on the textures seen from far away | `textures.js` `setup()`; `wrapped()` uses `textureGrad` | asteroids, planet, sky |
| T6 | textures used for something other than base colour | `ship.js` `emissiveMap` (windows, tail ring); alpha of `flare.png` for explosions, engine glow and the star; `planet_night.jpg` as emissive city lights | glowing windows, explosions, engine glow, the night side of the planet |
| S1 | ship scene graph with 4 levels (root → hull → wing → engine → flame); flames, wings and radar dish are animated | `ship.js` `makeShip()` and `animate()` | the ship; the flames get longer when you speed up |
| S2a | intro: 3 cubic Bézier pieces, C¹ at the joints, ends behind the ship | `cameras.js` `startIntro()`; `bezier.js` `Path`, `catmullRomVelocities()` | after pressing Enter on the start screen |
| S2b | chase camera: both the position and the look-at point follow the ship on Bézier curves | `cameras.js` `update()` (case `chase`); `bezier.js` `BezierFollower` | while playing |
| S2c | cockpit view; the switch goes along a Bézier curve in the ship's local frame | `cameras.js` `toggleView()`, `transitionTo()` | press C |
| S3 | the star is a `DirectionalLight` (plus a bright sprite in the sky); PBR materials (`MeshStandardNodeMaterial`); day and night sides on the planet | lights part in `main.js`; planet `emissiveNode` (city lights where n·l < 0, soft edge with `smoothstep`) | the lit and dark halves of the planet, the lit ship and rocks |
| S4 | God mode: game time stops, free camera, Bézier flight back, game continues | `cameras.js` `startGod()`, `update()` (case `god`), `endGod()`; `main.js` `frame()` (`gameDt = 0`) | press G |
| 3.3 | Instancing with per-instance attributes | `asteroids.js` (`InstancedMesh`, `setColorAt`, UV offset with `instancedBufferAttribute`); debris in `effects.js` | all 70 asteroids are one draw call |
| 3.3 | Multi-pass post-processing | post-processing part of `main.js`: scene pass, `bloom()`, then speed blur, red flash on a hit, vignette and the radar; ACES tone mapping | glow on lasers, flames and the star; red flash when hit; blur above 45 m/s |
| 3.3 | Shadow mapping (PCF) | shadow part of `main.js`; the shadow box follows the ship in `frame()` | the ship's shadow on big rocks and rocks' shadows on the ship (easiest to see in God mode) |
| 3.3 | Environment mapping | `main.js` `scene.environment = skyTex` for the metal hull; canopy in `ship.js` with `reflect()` and Schlick's Fresnel written in TSL | the canopy and the hull reflect the sky |
| 3.3 | Render-to-texture radar | radar part of `main.js` (`OrthographicCamera` → `RenderTarget` → drawn as a circle in the last pass) | bottom right corner |
| 3.3 | Particle effects | `effects.js` `Explosions` (flash sprites and a pool of 600 debris pieces) | every destroyed asteroid |

Render passes per frame: I counted them by wrapping `renderer.render`, and there are 17:
the radar view and its shadow map (2), the scene pass and its shadow map (2), bloom (1 bright pass,
2 blur passes for each of the 5 levels, 1 composite = 12) and the final full-screen pass (1).

## Assets

I made all textures myself with `tools/make_textures.py` using procedural noise. No images were
downloaded. The textures are `sky.jpg`, `planet_color.jpg`, `planet_night.jpg`, `rock_color.jpg`,
`rock_normal.png`, `hull_color.jpg`, `hull_normal.png`, `hull_emissive.png` and `flare.png`.
All the geometry is made in code (lathe, spheres, boxes, cylinders, cones). The "CS405" text on the hull
uses the DejaVu Sans Bold font, which is free to use. three.js r187 is under the MIT licence
(`vendor/LICENSE-three.txt`).

## Reused code

- Week 9 race game (`race/lib.js` and `race/steps/step04` to `step13`): the general structure (import map
  with the bundled r187, main loop with the render pass counter, HUD idea), `colourTexture`, `sphUV`, the
  seam fix `wrapped()`, the sky dome that moves with the camera, the speed blur + bloom + vignette pipeline,
  the minimap idea (I turned it into the radar), the shadow map setup with a box that follows the player,
  the free camera (yaw/pitch, W A S D, Q / E, Shift, drag) and `rng()` / `noise3()`.
- Lab 7: `sphUV`, `reflect()` and Schlick's Fresnel, which I used for the canopy.
- Lab 3 and Week 4: instancing (one draw call with a matrix per instance).

## AI use

- Tool:
- What I asked:
- What I kept:
