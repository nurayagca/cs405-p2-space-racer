// CS405 Project 2 · Space Racer — cubic Bézier curves, written by hand (Week 6).
// Used for every camera motion in the game (S2, S4) and nothing here calls Three.js's curve classes:
// THREE.Vector3 is only used as a 3-number container with add / lerp.
import * as THREE from 'three/webgpu';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _d = new THREE.Vector3(), _e = new THREE.Vector3();

// de Casteljau (Week 6, Level 4): three levels of lerps with the same t.
//   level 1: a = lerp(P0, P1, t), b = lerp(P1, P2, t), c = lerp(P2, P3, t)
//   level 2: d = lerp(a, b, t),   e = lerp(b, c, t)
//   level 3: B(t) = lerp(d, e, t)
export function deCasteljau(P0, P1, P2, P3, t, out = new THREE.Vector3()) {
  _a.copy(P0).lerp(P1, t); _b.copy(P1).lerp(P2, t); _c.copy(P2).lerp(P3, t);
  _d.copy(_a).lerp(_b, t); _e.copy(_b).lerp(_c, t);
  return out.copy(_d).lerp(_e, t);
}

// The derivative of a cubic Bézier is a quadratic Bézier on the differences (Week 6, Level 7):
//   B'(t) = 3 [ (1 − t)² (P1 − P0) + 2 (1 − t) t (P2 − P1) + t² (P3 − P2) ]
// It is in "units per unit of t"; divide by the duration T to get units per second.
export function bezierDerivative(P0, P1, P2, P3, t, out = new THREE.Vector3()) {
  const s = 1 - t;
  _a.subVectors(P1, P0).multiplyScalar(3 * s * s);
  _b.subVectors(P2, P1).multiplyScalar(6 * s * t);
  _c.subVectors(P3, P2).multiplyScalar(3 * t * t);
  return out.copy(_a).add(_b).add(_c);
}

// One cubic segment that is walked through in `duration` seconds.
export class Cubic {
  constructor(P0, P1, P2, P3, duration = 1) {
    this.P = [P0.clone(), P1.clone(), P2.clone(), P3.clone()];
    this.T = duration;
  }
  point(t, out) { const [a, b, c, d] = this.P; return deCasteljau(a, b, c, d, t, out); }
  // velocity in units per SECOND at parameter t:  B'(t) / T
  velocity(t, out) { const [a, b, c, d] = this.P; return bezierDerivative(a, b, c, d, t, out).divideScalar(this.T); }

  // Hermite form → Bézier form (Week 6, Level 10): start at p0 with velocity v0, end at p1 with
  // velocity v1 (both per second), taking T seconds.  P1 = P0 + v0·T/3,  P2 = P3 − v1·T/3.
  // Because B'(0) = 3 (P1 − P0) = v0·T, the curve starts with exactly the velocity v0:
  // rebuilding a curve from the camera's current position and velocity therefore never jerks (C¹).
  static hermite(p0, v0, p1, v1, T) {
    const P1 = p0.clone().addScaledVector(v0, T / 3);
    const P2 = p1.clone().addScaledVector(v1, -T / 3);
    return new Cubic(p0, P1, P2, p1, T);
  }
}

// A piecewise cubic path through anchors A0 … An with velocities V0 … Vn and segment durations.
// Every segment k is hermite(A_k, V_k, A_k+1, V_k+1, T_k): neighbouring segments share the anchor and
// the velocity there, so the path is C¹ in time at every joint. With equal durations it is also C¹ in
// the curve parameter: P1 of segment k+1 = 2·A − P2 of segment k (the handles are mirror images).
export class Path {
  constructor(anchors, velocities, durations) {
    this.segs = [];
    for (let k = 0; k + 1 < anchors.length; k++)
      this.segs.push(Cubic.hermite(anchors[k], velocities[k], anchors[k + 1], velocities[k + 1], durations[k]));
    this.T = durations.reduce((s, x) => s + x, 0);
  }
  // time τ in seconds since the start → which segment, and t inside it
  locate(tau) {
    let k = 0;
    while (k < this.segs.length - 1 && tau > this.segs[k].T) { tau -= this.segs[k].T; k++; }
    return [this.segs[k], THREE.MathUtils.clamp(tau / this.segs[k].T, 0, 1)];
  }
  point(tau, out) { const [s, t] = this.locate(tau); return s.point(t, out); }
  velocity(tau, out) { const [s, t] = this.locate(tau); return s.velocity(t, out); }
}

// Catmull–Rom style velocities for the inner anchors (Week 6, Level 10): v_k = (A_k+1 − A_k−1) / (T_k−1 + T_k).
// The first and last velocity are given (for example 0 = start and stop at rest).
export function catmullRomVelocities(anchors, durations, vStart, vEnd) {
  const v = [vStart.clone()];
  for (let k = 1; k < anchors.length - 1; k++)
    v.push(anchors[k + 1].clone().sub(anchors[k - 1]).divideScalar(durations[k - 1] + durations[k]));
  v.push(vEnd.clone());
  return v;
}

// A point that trails a moving goal along Bézier curves (the chase camera, S2 b).
// Every `every` seconds it builds a new cubic from where it is, with the velocity it has, to where the goal
// WILL be after T seconds (goal + goalVelocity · T), arriving with the goal's velocity. t advances by dt / T.
export class BezierFollower {
  constructor(T = 0.5, every = 0.1) {
    this.T = T; this.every = every;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.curve = null; this.t = 0; this.age = 0;
  }
  reset(pos, vel) { this.pos.copy(pos); this.vel.copy(vel); this.curve = null; this.age = this.every; }
  update(dt, goal, goalVel) {
    this.age += dt;
    if (!this.curve || this.age >= this.every) {
      const end = goal.clone().addScaledVector(goalVel, this.T);       // where the goal will be
      this.curve = Cubic.hermite(this.pos, this.vel, end, goalVel, this.T);   // P1 = P0 + v·T/3: C¹
      this.t = 0; this.age = 0;
    }
    this.t = Math.min(1, this.t + dt / this.T);                        // advance by dt / duration
    this.curve.point(this.t, this.pos);
    this.curve.velocity(this.t, this.vel);
    return this.pos;
  }
}
