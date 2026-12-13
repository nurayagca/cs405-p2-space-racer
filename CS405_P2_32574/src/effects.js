// CS405 Project 2 · Space Racer — laser bolts (G4) and explosions (particle effects: flash + debris).
import * as THREE from 'three/webgpu';
import { vec3, uv, float } from 'three/tsl';
import { segmentSphere } from './collide.js';

// ---------------------------------------------------------------- laser bolts
// A fixed pool of bolts (no allocation while playing). A bolt is a thin glowing cylinder whose colour is
// far above 1 in the HDR scene pass, so the bloom pass turns it into a glowing beam.
export class Lasers {
  constructor(scene, max = 48) {
    const geo = new THREE.CylinderGeometry(0.12, 0.12, 7, 8, 1, true);
    geo.rotateX(Math.PI / 2);                               // along z: then lookAt-style orientation is simple
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    // brighter in the middle of the bolt's length (uv.y along the cylinder): a soft-ended beam
    const along = uv().y.sub(0.5).abs().mul(2).oneMinus();
    mat.colorNode = vec3(1.2, 6.0, 2.0).mul(along.add(0.25));
    mat.opacityNode = along.mul(0.8).add(0.2);
    this.bolts = [];
    for (let i = 0; i < max; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      scene.add(m);
      this.bolts.push({ mesh: m, pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0 });
    }
    this.cooldown = 0;
    this.speed = 480;                                        // m/s, added to the ship's own velocity
    this.interval = 0.16;                                    // fire rate: at most 6.25 shots per second
    this.next = 0;                                           // alternate left / right gun
  }
  reset() { for (const b of this.bolts) { b.life = 0; b.mesh.visible = false; } this.cooldown = 0; }

  // fire if the cooldown allows it; dir: unit vector, shipVel: the ship's velocity (m/s)
  tryFire(dt, wantFire, muzzle, dir, shipVel) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (!wantFire || this.cooldown > 0) return false;
    const b = this.bolts.find(x => x.life <= 0);
    if (!b) return false;
    this.cooldown = this.interval;
    b.pos.copy(muzzle); b.prev.copy(muzzle);
    b.vel.copy(dir).multiplyScalar(this.speed).add(shipVel);
    b.life = 1.4;                                            // seconds: ≈ 700 m of range
    b.mesh.visible = true;
    b.mesh.position.copy(b.pos);
    b.mesh.lookAt(b.pos.clone().add(dir));                   // turns the mesh's +z along the bolt
    return true;
  }

  // move every bolt by v · dt and test the segment it swept this frame against every living asteroid
  update(dt, field, onHit) {
    if (dt === 0) return;
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);
      let best = null, bestS = 2;
      for (const a of field.list) {
        if (!a.alive) continue;
        const s = segmentSphere(b.prev, b.pos, a.pos, a.radius);
        if (s >= 0 && s < bestS) { bestS = s; best = a; }   // the FIRST rock along the segment
      }
      if (best) {
        const at = b.prev.clone().lerp(b.pos, bestS);
        b.life = 0;
        onHit(best, at);
      }
      if (b.life <= 0) b.mesh.visible = false;
    }
  }
}

// ---------------------------------------------------------------- explosions
// Each explosion = one flash (a sprite whose shape comes from flare.png's alpha channel, T6) that grows
// and fades, plus debris: small rocks from one InstancedMesh pool that fly outwards and spin.
export class Explosions {
  constructor(scene, flareTex, rockMaterial) {
    this.flashes = [];
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.SpriteNodeMaterial({ map: flareTex, transparent: true, depthWrite: false,
                                                 blending: THREE.AdditiveBlending, color: new THREE.Color(5, 2.6, 1.1) });
      const s = new THREE.Sprite(mat);
      s.visible = false;
      scene.add(s);
      this.flashes.push({ s, t: 0, life: 0, size: 1 });
    }
    const N = 600;
    const geo = new THREE.TetrahedronGeometry(1, 0);
    this.debris = new THREE.InstancedMesh(geo, rockMaterial, N);
    this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debris.frustumCulled = false;
    this.debris.castShadow = true;
    scene.add(this.debris);
    this.parts = Array.from({ length: N }, () => ({
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), q: new THREE.Quaternion(),
      axis: new THREE.Vector3(1, 0, 0), spin: 0, size: 0, life: 0, max: 1 }));
    this.M = new THREE.Matrix4(); this.S = new THREE.Vector3(); this.dq = new THREE.Quaternion();
    this.write();
  }
  reset() { for (const f of this.flashes) { f.life = 0; f.s.visible = false; } for (const p of this.parts) p.life = 0; this.write(); }

  spawn(at, radius, vel = new THREE.Vector3(), colour = null) {
    const f = this.flashes.find(x => x.life <= 0) || this.flashes[0];
    f.t = 0; f.life = 0.7; f.size = radius * 4.5; f.s.visible = true; f.s.position.copy(at);
    f.s.material.color.copy(colour || new THREE.Color(5, 2.6, 1.1));
    let n = Math.min(40, 10 + Math.round(radius * 3));
    for (const p of this.parts) {
      if (n <= 0) break;
      if (p.life > 0) continue;
      n--;
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      p.pos.copy(at).addScaledVector(dir, Math.random() * radius * 0.6);
      p.vel.copy(dir).multiplyScalar(6 + Math.random() * 14 + radius * 1.5).add(vel);
      p.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      p.spin = 2 + Math.random() * 6;
      p.size = (0.2 + Math.random() * 0.5) * Math.max(1, radius * 0.25);
      p.life = p.max = 1.5 + Math.random() * 1.5;
    }
  }

  update(dt) {
    if (dt === 0) return;
    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.t += dt; f.life -= dt;
      const k = f.t / (f.t + f.life);                         // 0 → 1 over the flash's life
      f.s.scale.setScalar(f.size * (0.3 + 0.9 * Math.sqrt(k)));
      f.s.material.opacity = (1 - k) * (1 - k);
      if (f.life <= 0) f.s.visible = false;
    }
    for (const p of this.parts) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.pos.addScaledVector(p.vel, dt);
      this.dq.setFromAxisAngle(p.axis, p.spin * dt);
      p.q.premultiply(this.dq);
    }
    this.write();
  }
  write() {
    this.parts.forEach((p, i) => {
      const s = p.life > 0 ? p.size * Math.min(1, p.life / (0.3 * p.max) ) : 0;   // shrink at the end of life
      this.M.compose(p.pos, p.q, this.S.set(s, s, s));
      this.debris.setMatrixAt(i, this.M);
    });
    this.debris.instanceMatrix.needsUpdate = true;
  }
}
