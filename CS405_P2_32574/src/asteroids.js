// CS405 Project 2 · Space Racer — the asteroid field (G3) as ONE InstancedMesh (Week 4, instancing).
// 70 asteroids = 1 draw call. Each instance has its own model matrix (T · R · S: position, tumbling
// rotation, non-uniform scale), its own colour (instanceColor) and its own texture offset — a per-instance
// attribute read in TSL — so that no two rocks look the same although they share one mesh and one material.
import * as THREE from 'three/webgpu';
import { vec2, texture, uv, normalMap, instancedBufferAttribute } from 'three/tsl';
import { colourTexture, dataTexture } from './textures.js';

// small deterministic random numbers (mulberry32, as in the Week 9 lib.js): the same field on every run
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 3D value noise (Week 9 lib.js noise3): random values at integer points, smoothly interpolated
function noise3(seed) {
  const R = rng(seed), H = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) H[i] = R();
  const hash = (x, y, z) => H[((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & 4095];
  const smooth = t => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a + (b - a) * t;
  return (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const fx = smooth(x - X), fy = smooth(y - Y), fz = smooth(z - Z);
    const z0 = lerp(lerp(hash(X, Y, Z), hash(X + 1, Y, Z), fx), lerp(hash(X, Y + 1, Z), hash(X + 1, Y + 1, Z), fx), fy);
    const z1 = lerp(lerp(hash(X, Y, Z + 1), hash(X + 1, Y, Z + 1), fx), lerp(hash(X, Y + 1, Z + 1), hash(X + 1, Y + 1, Z + 1), fx), fy);
    return lerp(z0, z1, fz);
  };
}

// A lumpy rock: a UV sphere whose vertices are pushed in or out along their direction by fractal noise.
// Noise of the POSITION: the duplicated vertices on the UV seam get the same displacement → no crack.
function rockGeometry() {
  const g = new THREE.SphereGeometry(1, 48, 28);      // keeps its UVs (u around, v pole to pole): T1
  const p = g.attributes.position, n3 = noise3(77), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let f = 0, amp = 0.5, fr = 1.3;
    for (let o = 0; o < 4; o++) { f += amp * n3(v.x * fr + 9, v.y * fr, v.z * fr); amp *= 0.5; fr *= 2.1; }
    v.multiplyScalar(0.72 + 0.55 * f);                // radius 0.72 … 1.27
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  // the seam vertices are separate vertices: average the normals of vertices at the same place,
  // otherwise the lighting shows a line where u wraps
  const nrm = g.attributes.normal, groups = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    v.set(0, 0, 0);
    for (const i of ids) v.x += nrm.getX(i), v.y += nrm.getY(i), v.z += nrm.getZ(i);
    v.normalize();
    for (const i of ids) nrm.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeBoundingSphere();
  return g;
}

export const ROUTE_HALF = 70;      // the flyable corridor: |x|, |y| ≤ 70 m around the line to the planet

export class AsteroidField {
  constructor(scene, count, zFrom, zTo) {
    this.count = count; this.zFrom = zFrom; this.zTo = zTo;
    const geo = rockGeometry();
    // per-instance attribute: a texture offset (u, v) for each rock
    this.uvOffset = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
    const aOffset = instancedBufferAttribute(this.uvOffset);
    const colour = colourTexture('rock_color.jpg', true);       // tileable, RepeatWrapping
    const normal = dataTexture('rock_normal.png', true);        // craters (T4), linear data
    const st = uv().mul(vec2(2, 1)).add(aOffset);                // u covers the circumference twice: square texels
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0.0 });
    mat.colorNode = texture(colour, st);                         // × instanceColor (Three.js multiplies it in)
    mat.normalNode = normalMap(texture(normal, st), vec2(1.4));   // the normal map read at the SAME (u, v)
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);   // rewritten every frame (tumbling)
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;                             // the instances move: no fixed bounding sphere
    this.mesh.name = 'asteroids';
    scene.add(this.mesh);
    this.list = [];
    this.reset();
  }

  // place the field (G3): sizes, shapes (non-uniform scale), orientations, spin, drift, colour, texture offset
  reset() {
    const R = rng(4052), up = new THREE.Vector3();
    this.list.length = 0;
    const span = this.zTo - this.zFrom;
    for (let i = 0; i < this.count; i++) {
      const big = i % 9 === 4;                                   // a few large rocks (the ship's shadow falls on them)
      const r = big ? 11 + R() * 7 : 2.2 + Math.pow(R(), 1.7) * 6.5;
      const z = this.zFrom + (i + 0.3 + R() * 0.4) / this.count * span;
      // most rocks near the route (the player must shoot or dodge), the big ones a little to the side
      const spread = big ? 45 : 32;
      const pos = new THREE.Vector3((R() - 0.5) * 2 * spread, (R() - 0.5) * 2 * spread * 0.7, z);
      const scale = new THREE.Vector3(0.75 + R() * 0.5, 0.65 + R() * 0.45, 0.8 + R() * 0.5).multiplyScalar(r);
      up.set(R() - 0.5, R() - 0.5, R() - 0.5).normalize();
      const drifting = R() < 0.55;
      const a = {
        pos, scale, r,
        // bounding sphere (G5): the rock's vertices lie within 1.27 × its largest scale; 1.1 is a fair
        // compromise between missing the bumps and hitting empty space
        radius: Math.max(scale.x, scale.y, scale.z) * 1.1,
        q: new THREE.Quaternion().setFromAxisAngle(up, R() * Math.PI * 2),
        axis: new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize(),
        spin: (0.15 + R() * 0.9) * (big ? 0.3 : 1),            // rad/s
        vel: drifting ? new THREE.Vector3((R() - 0.5) * 9, (R() - 0.5) * 6, (R() - 0.5) * 4) : new THREE.Vector3(),
        alive: true, big,
      };
      this.list.push(a);
      const c = new THREE.Color().setHSL(0.03 + R() * 0.1, 0.15 + R() * 0.35, 0.45 + R() * 0.35);   // brown … grey
      this.mesh.setColorAt(i, c);
      this.uvOffset.setXY(i, R(), R());
    }
    this.mesh.instanceColor.needsUpdate = true;
    this.uvOffset.needsUpdate = true;
    this.writeMatrices();
  }

  // tumbling and drifting, by speed × dt (frame-rate independent); drifting rocks bounce off the corridor walls
  update(dt) {
    const dq = new THREE.Quaternion();
    for (const a of this.list) {
      if (!a.alive) continue;
      a.pos.addScaledVector(a.vel, dt);
      if (Math.abs(a.pos.x) > ROUTE_HALF) a.vel.x = -Math.sign(a.pos.x) * Math.abs(a.vel.x);
      if (Math.abs(a.pos.y) > ROUTE_HALF) a.vel.y = -Math.sign(a.pos.y) * Math.abs(a.vel.y);
      dq.setFromAxisAngle(a.axis, a.spin * dt);
      a.q.premultiply(dq);
    }
    this.writeMatrices();
  }

  writeMatrices() {
    const M = new THREE.Matrix4(), zero = new THREE.Vector3(0, 0, 0);
    this.list.forEach((a, i) => {
      M.compose(a.pos, a.q, a.alive ? a.scale : zero);          // a destroyed rock: scale 0, nothing to draw
      this.mesh.setMatrixAt(i, M);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  kill(a) { a.alive = false; }
  get alive() { return this.list.filter(a => a.alive); }
}
