// CS405 Project 2 · Space Racer — the spaceship: a scene graph (Weeks 2–4, S1).
//
//   root            Group: the ship's place and attitude in the world (moved by the game every frame)
//    └─ hull        Group: the body's frame (no scale on it: scale only at the leaves, Week 2)
//        ├─ body    lathe mesh, textured: colour + normal map + emissive map
//        ├─ canopy  glass, environment-mapped in TSL with Fresnel
//        ├─ fin
//        ├─ wingL / wingR        Group  ← animated: they flex with the bank
//        │    ├─ plate           mesh
//        │    └─ engineL / engineR   Group (pod at the wing tip)
//        │         ├─ pod, nozzle    meshes
//        │         ├─ flame          ← animated: length follows the throttle and flickers
//        │         ├─ glow           sprite with an alpha texture (T6)
//        │         └─ gun            laser muzzle
//        └─ radar   Group ← animated: spins
//   Depth: root → hull → wing → engine → flame (four levels below the root).
// Every node's local matrix is T · R · S (Three.js composes position, rotation, scale in that order).
// Local frame: +z forward (nose), +y up, +x to the pilot's LEFT. Units: metres; length ≈ 7 m, span ≈ 7.6 m.
import * as THREE from 'three/webgpu';
import { vec3, float, uniform, positionWorld, cameraPosition, normalWorld, reflect, mix, uv } from 'three/tsl';
import { colourTexture, dataTexture, sphUV, wrapped } from './textures.js';

export function makeShip(skyTex, flareTex) {
  const root = new THREE.Group();
  root.name = 'ship';
  const hull = new THREE.Group();
  root.add(hull);

  // ---- materials (T1, T4, T6): one hull material shared by the body, wings and engine pods
  const hullMat = new THREE.MeshStandardNodeMaterial({
    map: colourTexture('hull_color.jpg'),              // sRGB colour map (T1)
    normalMap: dataTexture('hull_normal.png'),         // linear data: panel seams and rivets (T4)
    normalScale: new THREE.Vector2(1.2, 1.2),
    emissiveMap: colourTexture('hull_emissive.png'),   // T6: cabin windows and the tail ring glow
    emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 2.2,   // > 1 in the HDR pass: the bloom picks it up
    metalness: 0.55, roughness: 0.38,                  // reflects the sky through scene.environment (PMREM)
  });
  const darkMat = new THREE.MeshStandardNodeMaterial({ color: 0x1a1d24, metalness: 0.7, roughness: 0.45 });

  // ---- body: a profile (radius, z) turned on a lathe (Week 6, surfaces of revolution).
  // LatheGeometry's axis is y and its UVs are u = around, v = along the profile; rotation.x = +90° turns
  // the lathe's +y into the ship's +z (the nose). The squash (scale) is on this leaf mesh only.
  const profile = [[0.0, -3.4], [0.55, -3.4], [0.75, -3.0], [0.95, -2.0], [1.0, -0.6], [0.92, 0.6],
                   [0.72, 1.7], [0.45, 2.7], [0.18, 3.4], [0.0, 3.7]].map(([r, z]) => new THREE.Vector2(r, z));
  const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 48), hullMat);
  body.rotation.x = Math.PI / 2;
  body.scale.set(1, 1, 0.8);                           // lathe z = ship −y after the rotation: 20 % flatter
  hull.add(body);

  // ---- canopy: an ellipsoid of glass. Its colour is written in TSL (Lab 7 TODO 2 and TODO 4):
  //   r = reflect(v, n)                      the mirror direction (Week 9)
  //   F = F0 + (1 − F0)(1 − cos θ)^5         Schlick's Fresnel, cos θ = n · (−v), F0 = 0.04 for glass
  //   colour = mix(dark tinted glass, the sky seen in direction r, F)
  const canopyMat = new THREE.MeshBasicNodeMaterial();
  const V = positionWorld.sub(cameraPosition).normalize();   // unit vector eye → point
  const R = reflect(V, normalWorld);
  const cosT = V.negate().dot(normalWorld).clamp(0, 1);
  const F = float(0.04).add(float(0.96).mul(cosT.oneMinus().pow(5)));
  const skyInR = wrapped(skyTex, sphUV(R)).rgb.mul(2.5);     // environment mapping: the sky picture at r
  canopyMat.colorNode = mix(vec3(0.015, 0.05, 0.09), skyInR, F.mul(0.8).add(0.2));
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20), canopyMat);
  canopy.position.set(0, 0.55, 1.0);
  canopy.scale.set(0.52, 0.42, 1.3);
  hull.add(canopy);

  // ---- fin on top, at the back
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 1.4), hullMat);
  fin.position.set(0, 1.05, -2.3);
  hull.add(fin);

  // ---- wings → engines → flames, mirrored left / right
  const throttle = uniform(0.5);                      // 0 … 1, set by the game every frame (no recompile)
  // the flame: a cone whose uv.y runs from 0 at the base to 1 at the tip. Hot (HDR, > 1: bloom) at the base,
  // blue and transparent at the tip. Additive blending: it only adds light.
  const flameMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false,
                                                     blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  flameMat.colorNode = mix(vec3(4.0, 2.3, 1.0), vec3(0.25, 0.45, 1.6), uv().y).mul(throttle.mul(0.8).add(0.4));
  flameMat.opacityNode = uv().y.oneMinus().pow(1.3);
  const wings = [], flames = [], glows = [], guns = [];
  for (const side of [1, -1]) {                       // +1 left, −1 right
    const wing = new THREE.Group();                    // pivot at the wing root, on the side of the body
    wing.position.set(side * 0.75, -0.1, -0.6);
    hull.add(wing);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.14, 1.9), hullMat);
    plate.position.set(side * 1.5, 0, 0);
    wing.add(plate);

    const engine = new THREE.Group();                  // at the wing tip
    engine.position.set(side * 3.05, 0, 0);
    wing.add(engine);
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 2.4, 24), hullMat);
    pod.rotation.x = Math.PI / 2;                      // cylinder axis y → ship z
    engine.add(pod);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.30, 0.3, 24, 1, true), darkMat);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.z = -1.25;
    engine.add(nozzle);

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1, 20, 1, true), flameMat);
    flame.rotation.x = -Math.PI / 2;                   // the cone's tip (+y) points backwards (−z)
    engine.add(flame);
    flames.push(flame);

    const glow = new THREE.Sprite(new THREE.SpriteNodeMaterial({
      map: flareTex, color: new THREE.Color(1.8, 1.0, 0.55), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending }));           // T6: flare.png's ALPHA channel shapes the glow
    glow.position.z = -1.45;
    engine.add(glow);
    glows.push(glow);

    const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.2, 8), darkMat);
    gun.rotation.x = Math.PI / 2;                      // its local +y end points forward
    gun.position.set(0, -0.3, 1.3);
    engine.add(gun);
    guns.push(gun);
    wings.push({ wing, side });
  }

  // ---- radar dish on the back: spins
  const radar = new THREE.Group();
  radar.position.set(0, 0.62, -1.5);
  hull.add(radar);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 8), darkMat);
  mast.position.y = 0.15; radar.add(mast);
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.06, 0.16, 20), darkMat);
  dish.position.y = 0.32; dish.rotation.x = 0.5; radar.add(dish);

  root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  canopy.castShadow = false;
  flames.forEach(f => { f.castShadow = f.receiveShadow = false; });

  // ---- animation of the parts, called every frame with the GAME time (it stops when the game is paused)
  function animate(dt, t, thr, bank) {
    throttle.value = thr;
    flames.forEach((f, i) => {
      const len = 1.0 + 2.8 * thr + 0.25 * Math.sin(t * 47 + i * 2.1) + 0.12 * Math.sin(t * 29 + i);   // flicker
      f.scale.set(1, len, 1);                          // scale on the leaf: stretches the cone along its axis
      f.position.z = -1.4 - len / 2;                   // keep the cone's base on the nozzle
    });
    glows.forEach((g, i) => g.scale.setScalar(1.2 + 1.0 * thr + 0.15 * Math.sin(t * 40 + i)));
    for (const { wing, side } of wings) wing.rotation.z = -side * bank * 0.18;   // the wings flex with the bank
    radar.rotation.y += dt * 3.0;
  }

  // world position of a muzzle: the front end (+y = forward after the rotation) of each gun
  const muzzle = (i, out) => guns[i].localToWorld(out.set(0, 0.6, 0));
  // collision sphere in the ship's frame (G5): centre and radius
  const bound = { centre: new THREE.Vector3(0, 0, 0.2), radius: 2.4 };
  return { root, hull, body, canopy, wings: wings.map(w => w.wing), flames, glows, guns, radar, animate, bound, muzzle };
}
