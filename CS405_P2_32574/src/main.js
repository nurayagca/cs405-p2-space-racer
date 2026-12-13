// CS405 Project 2 · Space Racer — main program: renderer, scene, game states, input, HUD, the frame loop.
// Three.js r187, WebGPURenderer + TSL. Structure and several pieces adapted from the Week 9 race game
// (see README, "Reused code"). Units: metres and seconds. The route runs along +z from the origin to the planet.
import * as THREE from 'three/webgpu';
import { vec2, vec3, vec4, float, uniform, pass, screenUV, mix, smoothstep, select, texture, length, luminance,
         positionGeometry, positionWorld, normalWorld, cameraPosition } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { colourTexture, setMaxAnisotropy, sphUV, wrapped, texturesLoaded } from './textures.js';
import { makeShip } from './ship.js';
import { AsteroidField, ROUTE_HALF } from './asteroids.js';
import { Lasers, Explosions } from './effects.js';
import { spheresOverlap } from './collide.js';
import { CameraDirector } from './cameras.js';

const params = new URLSearchParams(location.search);

// ---------------------------------------------------------------- game constants
const SPEED_MIN = 26, SPEED_MAX = 70, SPEED_START = 40;   // m/s along the route (G1: minimum above zero)
const LATERAL = 28;                                  // m/s sideways / up-down at full stick
const PLANET_C = new THREE.Vector3(0, 0, 5300), PLANET_R = 450, WIN_R = 1.5 * PLANET_R;   // G2
const LIVES = 3, INVULN = 2.0;                       // G5
// towards the star (unit vector); the same direction is painted into sky.jpg by tools/make_textures.py
const SUN_DIR = new THREE.Vector3(0.62, 0.62, -0.48).normalize();

// ---------------------------------------------------------------- renderer, camera, scene (Weeks 1–4)
const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.toneMapping = THREE.ACESFilmicToneMapping;  // HDR → display (Week 7, Level 18), applied by the pipeline
renderer.toneMappingExposure = 1.0;
renderer.setClearColor(0x000000, 1);
setMaxAnisotropy(renderer.getMaxAnisotropy());
document.body.appendChild(renderer.domElement);

// Depth (Week 4, depth precision): near 0.3 m, far 15 km. The sky is drawn without depth writes, so the
// depth buffer only has to separate real objects; the planet (5 km) and the rocks (≥ 1 m) never overlap
// at similar depths, so 0.3 … 15000 gives no z-fighting.
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 15000);
camera.layers.enable(2);                             // layer 2: things only the main camera sees (sky, star)
const scene = new THREE.Scene();

// ---------------------------------------------------------------- textures (T1–T6)
const skyTex = colourTexture('sky.jpg');             // equirectangular, sRGB
const flareTex = colourTexture('flare.png');         // white with a soft ALPHA: T6 (explosions, glow, star)

// ---------------------------------------------------------------- sky (T3): a sphere around the camera, seen from inside
// spherical mapping from the direction of each pixel; drawn first, without depth writes, so it never hides
// anything and is never cut by the far plane (radius 10 km < far 15 km, centred on the camera every frame)
const skyMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
skyMat.colorNode = wrapped(skyTex, sphUV(positionGeometry.normalize()));
const sky = new THREE.Mesh(new THREE.SphereGeometry(10000, 64, 32), skyMat);
sky.renderOrder = -1;
sky.layers.set(2);
scene.add(sky);
// environment map for the physically based materials (the ship's metal reflects the nebulae): Three.js
// pre-filters it by roughness (PMREM) once
// (set after all textures have loaded, at the end of this file)
skyTex.mapping = THREE.EquirectangularReflectionMapping;
scene.environmentIntensity = 0.9;

// the star: a bright sprite in the star's direction (HDR colour → the bloom pass makes it glow)
const star = new THREE.Sprite(new THREE.SpriteNodeMaterial({ map: flareTex, color: new THREE.Color(9, 7, 4.5),
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
star.scale.setScalar(1400);
star.layers.set(2);
scene.add(star);

// ---------------------------------------------------------------- lights (S3)
const sun = new THREE.DirectionalLight(0xfff1e0, 3.4);   // the star: parallel light, only its DIRECTION matters
scene.add(sun, sun.target);
scene.add(new THREE.AmbientLight(0x5a6890, 0.35));       // a little light on the night side of everything
const sunDirU = uniform(SUN_DIR.clone());

// ---- shadow mapping (Week 9 Thursday, Williams 1978): pass 1 renders depth as seen from the star into a
// 2048² map; pass 2 compares each pixel's depth in light space with it. The orthographic shadow box
// (90 m × 90 m) follows the ship, so the ship shadows the rocks around it and the rocks shadow the ship.
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;            // percentage-closer filtering (Reeves 1987)
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 800 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.0005;                               // shadow acne (Level 8): a small constant bias …
sun.shadow.normalBias = 0.04;                            // … and a slope-scaled one along the normal

// ---------------------------------------------------------------- the planet (G2, T2, S3)
// T2: spherical mapping computed in TSL from the OBJECT-space position (positionGeometry), not the sphere's UVs.
// Object space: when the planet turns, the picture turns with it. wrapped() fixes the mip seam at u = 0 / 1.
const planetDay = colourTexture('planet_color.jpg');
const planetNight = colourTexture('planet_night.jpg');
const planetMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
const pUV = sphUV(positionGeometry.normalize());
// ?noseamfix shows what happens without the fix (a line of wrong mip levels along the seam)
planetMat.colorNode = params.has('noseamfix') ? texture(planetDay, pUV) : wrapped(planetDay, pUV);
// day / night (S3): the star lights the day side through the normal lighting (n · l). On the night side,
// where n · l < 0, the city lights (an emissive texture, T6) are switched on with a soft terminator.
const nDotL = normalWorld.dot(sunDirU);
const night = smoothstep(-0.12, 0.1, nDotL).oneMinus();
// a thin atmosphere: brighter at grazing angles (1 − |n · v|)³, only on the lit side
const viewDir = cameraPosition.sub(positionWorld).normalize();
const rim = normalWorld.dot(viewDir).abs().oneMinus().pow(3);
const atmosphere = vec3(0.25, 0.55, 1.0).mul(rim).mul(smoothstep(-0.35, 0.5, nDotL)).mul(1.4);
planetMat.emissiveNode = wrapped(planetNight, pUV).rgb.mul(night).mul(2.2).add(atmosphere);
const planet = new THREE.Mesh(new THREE.SphereGeometry(PLANET_R, 160, 80), planetMat);
planet.position.copy(PLANET_C);
planet.rotation.z = 0.35;                                // a tilted axis
scene.add(planet);

// ---------------------------------------------------------------- the ship (S1)
const ship = makeShip(skyTex, flareTex);
scene.add(ship.root);
// radar marker (layer 1: only the radar camera sees it)
const marker = new THREE.Mesh(new THREE.ConeGeometry(9, 22, 3), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(0.3, 3, 1) }));
marker.rotation.x = Math.PI / 2;                         // the tip points forward (+z)
marker.position.y = 20;
marker.layers.set(1);
ship.root.add(marker);

// ---------------------------------------------------------------- asteroids, lasers, explosions
const field = new AsteroidField(scene, 70, 320, 4500);   // G3: 70 rocks between z = 320 m and 4.5 km
const lasers = new Lasers(scene);
const debrisMat = new THREE.MeshStandardNodeMaterial({ map: colourTexture('rock_color.jpg', true), roughness: 0.9 });
const booms = new Explosions(scene, flareTex, debrisMat);

// ---------------------------------------------------------------- render to texture: the radar (3.3)
// An orthographic camera 300 m above the ship looks straight down; its picture goes into a 256² texture
// that the last post-processing pass draws in a circle in the corner.
const radarRT = new THREE.RenderTarget(256, 256);
const radarCam = new THREE.OrthographicCamera(-160, 160, 160, -160, 1, 700);
radarCam.up.set(0, 0, 1);                                // the ship's forward (+z) is "up" on the radar
radarCam.layers.set(0); radarCam.layers.enable(1);       // sees the scene and the marker, not the sky (layer 2)

// ---------------------------------------------------------------- post-processing: multi-pass (Weeks 7, 9)
// pass 1: the scene into an HDR texture · bloom: bright-pass + blurs (BloomNode) · last pass: speed blur,
// red flash on a hit, vignette, radar overlay; then tone mapping and sRGB encoding for the display.
const pipeline = new THREE.RenderPipeline(renderer);
const scenePass = pass(scene, camera);
const colour = scenePass.getTextureNode('output');
const speedU = uniform(0), flashU = uniform(0), aspectU = uniform(16 / 9);
const toCentre = screenUV.sub(0.5);
let sum = vec3(0);
for (let i = 0; i < 6; i++)                              // speed blur: 6 samples towards the centre (Week 9 step 9)
  sum = sum.add(colour.sample(screenUV.sub(toCentre.mul(speedU.mul(i / 6)))).rgb);
const glow = bloom(colour, 0.85, 0.4, 0.75);             // strength, radius, threshold (linear HDR)
let final = sum.div(6).add(glow.rgb);
// red flash when a rock hits the ship: strongest at the edges of the screen
const edge = toCentre.length().mul(1.8).clamp(0, 1);
final = mix(final, vec3(1.0, 0.05, 0.03), flashU.mul(edge.mul(0.75).add(0.25)).clamp(0, 0.85));
final = final.mul(float(1).sub(toCentre.length().mul(0.85).pow(2.6)));   // vignette
// radar: a circle at the bottom right; m = (0,0)…(1,1) inside its square (screenUV: y down)
const rSize = 0.16;
const rH = aspectU.mul(rSize);                           // the same size in y: screenUV units are not square
const m = screenUV.sub(vec2(0.985 - rSize, float(0.95).sub(rH))).div(vec2(rSize, rH));
const d = length(m.sub(0.5));
const radarPic = texture(radarRT.texture, m).rgb;       // as in Week 9 step 10 (minimap)
// everything the radar camera sees is drawn in radar green, the brighter the more it reflects
const radarCol = mix(vec3(0.0, 0.06, 0.035), vec3(0.35, 1.6, 0.7), luminance(radarPic).mul(5).clamp(0, 1));
const ring = smoothstep(0.465, 0.485, d);                // a bright border just inside the circle
final = select(d.lessThan(0.5), mix(radarCol, vec3(0.3, 1.0, 0.6), ring), final);
pipeline.outputNode = vec4(final, 1);

// ---------------------------------------------------------------- cameras (S2, S4)
const shipVel = new THREE.Vector3();
const director = new CameraDirector(camera, ship.root, () => shipVel);

// ---------------------------------------------------------------- game state (G1–G8)
const G = {
  state: 'start',            // start · intro · playing · paused · god · godReturn · over · win
  lives: LIVES, score: 0, time: 0,
  pos: new THREE.Vector3(), vx: 0, vy: 0, speed: SPEED_START, bank: 0,
  invuln: 0, flash: 0,
};

function resetGame() {
  Object.assign(G, { lives: LIVES, score: 0, time: 0, vx: 0, vy: 0, speed: SPEED_START, bank: 0, invuln: 0, flash: 0 });
  G.pos.set(0, 0, 0);
  shipVel.set(0, 0, 0);
  field.reset(); lasers.reset(); booms.reset();
  ship.root.visible = true;
  director.view = 'chase';
  poseShip(0);
}
function poseShip(dt) {
  // the scene graph's root: position, then attitude from the stick (bank into the turn, nose up/down)
  const r = ship.root;
  r.position.copy(G.pos);
  const bx = G.vx / LATERAL, by = G.vy / LATERAL;
  G.bank = bx;
  r.rotation.set(-by * 0.28, bx * 0.12, -bx * 0.6, 'YXZ');
  r.updateMatrixWorld(true);
}

// ---------------------------------------------------------------- input
const key = {};
let wheel = 0;
const setState = s => { G.state = s; showScreen(); };
addEventListener('keydown', e => {
  if (e.repeat && !['Space'].includes(e.code)) { if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault(); return; }
  key[e.code] = true;
  const s = G.state;
  if (e.code === 'Enter' || (e.code === 'Space' && s === 'start')) {
    if (s === 'start') { director.startIntro(); setState('intro'); }
    else if (s === 'intro') director.tau = 1e9;        // skip the fly-in
  }
  if (e.code === 'KeyR' && s !== 'start') { resetGame(); director.startScreen(); director.startIntro(); setState('intro'); }
  if (e.code === 'KeyP') { if (s === 'playing') setState('paused'); else if (s === 'paused') setState('playing'); }
  if (e.code === 'KeyG') {
    if (s === 'playing' || s === 'paused') { director.startGod(); setState('god'); }
    else if (s === 'god') { director.endGod(() => setState('playing')); setState('godReturn'); }
  }
  if (e.code === 'KeyC' && s === 'playing') director.toggleView();
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => { key[e.code] = false; });
addEventListener('blur', () => { for (const k in key) key[k] = false; });
const cv = renderer.domElement;
let dragging = false, lx = 0, ly = 0;
cv.addEventListener('pointerdown', e => { if (G.state !== 'god') return; dragging = true; lx = e.clientX; ly = e.clientY; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', e => { if (!dragging) return; director.turnFree(e.clientX - lx, e.clientY - ly); lx = e.clientX; ly = e.clientY; });
cv.addEventListener('pointerup', () => { dragging = false; });
cv.addEventListener('wheel', e => { if (G.state !== 'god') return; e.preventDefault(); wheel -= e.deltaY * 0.05; }, { passive: false });

// ---------------------------------------------------------------- HUD and screens (G6, G7, G8)
const $ = id => document.getElementById(id);
const CONTROLS = `<table>
  <tr><td>← → ↑ ↓</td><td>steer left / right / up / down</td></tr>
  <tr><td>W / S</td><td>faster / slower (${SPEED_MIN}–${SPEED_MAX} m/s, never stops)</td></tr>
  <tr><td>Space</td><td>fire the lasers (hold)</td></tr>
  <tr><td>C</td><td>chase / cockpit view</td></tr>
  <tr><td>P</td><td>pause</td></tr>
  <tr><td>G</td><td>God mode: drag to look · W A S D move · Q / E down / up · Shift fast · G back</td></tr>
  <tr><td>R</td><td>restart</td></tr></table>`;
function showScreen() {
  const s = G.state, el = $('screen'), b = $('banner');
  const card = html => `<div class="card box">${html}</div>`;
  el.innerHTML =
    s === 'start' ? card(`<h1>SPACE RACER</h1><h2>Fly to the blue planet. Shoot the asteroids, dodge the rest. Three lives.</h2>${CONTROLS}<div class="go">Press ENTER to launch</div>`)
  : s === 'paused' ? card(`<h1>PAUSED</h1><h2>P to continue · G for God mode · R to restart</h2>`)
  : s === 'over' ? card(`<h1 style="color:#ff6a7a">GAME OVER</h1><h2>All three lives lost.</h2><div class="big">Score: ${G.score}</div><div class="go">R to try again</div>`)
  : s === 'win' ? card(`<h1>PLANET REACHED</h1><h2>${G.lives} ${G.lives === 1 ? 'life' : 'lives'} left · ${G.time.toFixed(1)} s</h2><div class="big">Score: ${G.score} asteroid${G.score === 1 ? '' : 's'}</div><div class="go">R to play again</div>`)
  : '';
  b.style.display = s === 'god' || s === 'godReturn' || s === 'intro' ? 'block' : 'none';
  b.innerHTML = s === 'god' ? 'GOD MODE · game paused · drag to look · W A S D · Q / E · Shift · G to return'
              : s === 'godReturn' ? 'returning to the game camera …' : 'INTRO · Enter to skip';
  $('keys').innerHTML = s === 'god' ? '<b>G</b> back to the game' : '<b>←↑→↓</b> steer · <b>W/S</b> speed · <b>Space</b> fire · <b>C</b> view · <b>P</b> pause · <b>G</b> God mode · <b>R</b> restart';
}
function updateHud(fps, passes) {
  const dist = Math.max(0, G.pos.distanceTo(PLANET_C) - WIN_R);
  $('hud').innerHTML =
    `<div class="lives">${'♥'.repeat(G.lives)}<span style="color:#444">${'♥'.repeat(LIVES - G.lives)}</span></div>`
    + `<div>SCORE <span class="big">${G.score}</span></div>`
    + `<div>PLANET ${(dist / 1000).toFixed(2)} km</div>`
    + `<div>SPEED ${G.speed.toFixed(0)} m/s · ${G.time.toFixed(1)} s</div>`;
  $('info').textContent = `${director.mode === 'cockpit' || director.view === 'cockpit' ? 'cockpit' : 'chase'} view · ${passes} render passes / frame · ${fps.toFixed(0)} fps · ${G.state}`;
}

// ---------------------------------------------------------------- game update (only while the game clock runs)
const tmpV = new THREE.Vector3(), shipC = new THREE.Vector3(), muzzle = new THREE.Vector3();
let gunSide = 0;
function updatePlaying(dt) {
  G.time += dt;
  // G1: steering changes the sideways velocity smoothly; speed between SPEED_MIN and SPEED_MAX
  const ix = (key.ArrowLeft ? 1 : 0) - (key.ArrowRight ? 1 : 0);   // +x is the pilot's left
  const iy = (key.ArrowUp ? 1 : 0) - (key.ArrowDown ? 1 : 0);
  const k = Math.min(1, dt * 3.5);
  G.vx += (ix * LATERAL - G.vx) * k;
  G.vy += (iy * LATERAL - G.vy) * k;
  if (key.KeyW) G.speed += 22 * dt;
  if (key.KeyS) G.speed -= 22 * dt;
  G.speed = THREE.MathUtils.clamp(G.speed, SPEED_MIN, SPEED_MAX);
  shipVel.set(G.vx, G.vy, G.speed);
  G.pos.addScaledVector(shipVel, dt);                    // everything moves by velocity × dt
  for (const c of ['x', 'y']) {                          // the corridor's walls
    const lim = ROUTE_HALF - 4;
    if (Math.abs(G.pos[c]) > lim) { G.pos[c] = Math.sign(G.pos[c]) * lim; if (c === 'x') G.vx = 0; else G.vy = 0; }
  }
  poseShip(dt);
  // G4: fire from the two guns in turn, along the direction of flight
  const dir = tmpV.copy(shipVel).normalize();
  if (lasers.tryFire(dt, key.Space, ship.muzzle(gunSide, muzzle), dir, shipVel)) gunSide = 1 - gunSide;
  // G5: ship ↔ asteroid, bounding spheres
  G.invuln = Math.max(0, G.invuln - dt);
  ship.root.localToWorld(shipC.copy(ship.bound.centre));
  if (G.invuln === 0) {
    for (const a of field.list) {
      if (!a.alive || !spheresOverlap(shipC, ship.bound.radius, a.pos, a.radius)) continue;
      field.kill(a);                                     // the rock is destroyed, no point for it
      booms.spawn(a.pos, a.r, shipVel);
      G.lives--; G.flash = 1; G.invuln = INVULN;
      if (G.lives === 0) {
        booms.spawn(shipC, 4, shipVel, new THREE.Color(6, 3, 1.2));
        booms.spawn(shipC.clone().add(new THREE.Vector3(2, 1, 0)), 3, shipVel);
        ship.root.visible = false;
        shipVel.set(0, 0, 0);                            // the wreck stops: the chase camera stops with it
        setState('over');
      }
      break;
    }
  }
  // blinking while invulnerable (every 0.1 s), G5
  if (G.state === 'playing') ship.root.visible = G.invuln > 0 ? Math.floor(G.invuln * 10) % 2 === 0 : true;
  // G2: reached the planet's sphere?
  if (G.state === 'playing' && G.pos.distanceTo(PLANET_C) < WIN_R) { ship.root.visible = true; setState('win'); }
}

// ---------------------------------------------------------------- the frame loop
let passes = 0, shownPasses = 0, last = performance.now(), fps = 60, fAcc = 0, fN = 0;
const render = renderer.render.bind(renderer);
renderer.render = (...a) => { passes++; return render(...a); };   // count every render pass (as in Week 9)

function frame() {
  const now = performance.now();
  let realDt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fN++; fAcc += realDt; if (fAcc > 0.5) { fps = fN / fAcc; fN = 0; fAcc = 0; }

  // the GAME clock: stopped while paused or in God mode (dt = 0); the render loop keeps running (S4)
  const s = G.state;
  const gameDt = s === 'playing' || s === 'over' || s === 'win' ? realDt : 0;
  const worldDt = s === 'start' || s === 'intro' ? realDt : gameDt;   // the field tumbles behind the menus

  if (s === 'playing') updatePlaying(gameDt);
  if (s === 'win') { G.speed = Math.max(0, G.speed - 30 * gameDt); G.vx *= 0.95; G.vy *= 0.95;
                     shipVel.set(G.vx, G.vy, G.speed); G.pos.addScaledVector(shipVel, gameDt); poseShip(gameDt); }
  field.update(worldDt);
  lasers.update(gameDt, field, (a, at) => {               // G4, G6: a laser hit destroys the rock: +1 point
    field.kill(a); booms.spawn(at, a.r, a.vel); G.score++;
  });
  booms.update(worldDt);
  G.flash *= Math.exp(-3.5 * gameDt);
  const animT = (window.__animT = (window.__animT || 0) + (s === 'paused' || s === 'god' || s === 'godReturn' ? 0 : realDt));
  ship.animate(gameDt || (s === 'start' || s === 'intro' ? realDt : 0), animT,
               s === 'playing' ? (G.speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN) * 0.8 + 0.2 : 0.15, G.bank);
  planet.rotation.y += 0.01 * gameDt;                     // the planet turns slowly (its texture turns with it)

  // cameras
  director.update(gameDt, realDt, key, wheel); wheel = 0;
  if (director.mode === 'introDone') { director.enter('chase'); setState('playing'); }

  // things that follow the camera or the ship
  sky.position.copy(camera.position);
  star.position.copy(camera.position).addScaledVector(SUN_DIR, 9000);
  sun.target.position.copy(G.pos);
  sun.position.copy(G.pos).addScaledVector(SUN_DIR, 400);
  sun.target.updateMatrixWorld();

  // pass: radar (render to texture)
  passes = 0;
  radarCam.position.set(G.pos.x, G.pos.y + 300, G.pos.z + 110);   // the ship sits in the lower part: more of what is ahead
  radarCam.lookAt(G.pos.x, G.pos.y, G.pos.z + 110);
  renderer.setRenderTarget(radarRT);
  renderer.render(scene, radarCam);
  renderer.setRenderTarget(null);

  // the final picture: scene pass + bloom + last pass
  speedU.value = s === 'playing' ? 0.035 * Math.max(0, G.speed - 45) / (SPEED_MAX - 45) : 0;
  flashU.value = G.flash;
  aspectU.value = camera.aspect;
  pipeline.render();
  shownPasses = passes;
  updateHud(fps, shownPasses);
  window.__game.frames++;
}

// ---------------------------------------------------------------- start
const resize = () => {
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();
document.getElementById('screen').innerHTML = '<div class="card box"><h2>loading textures …</h2></div>';
await texturesLoaded();                                  // no frame before every picture is on the GPU side
scene.environment = skyTex;
resetGame();
director.startScreen();
showScreen();
window.__game = { G, director, field, ship, planet, camera, renderer, frames: 0 };   // for looking around in the console
renderer.setAnimationLoop(frame);
