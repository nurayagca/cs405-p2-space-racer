// CS405 Project 2 · Space Racer — every game-camera motion is a cubic Bézier evaluated in bezier.js (S2, S4).
//
//   intro     piecewise cubic Bézier, C¹ at the joints, ends behind the ship                     (S2 a)
//   chase     position and look-at target trail the ship along Bézier curves (BezierFollower)     (S2 b)
//   cockpit   rigidly attached to the ship; reached from / left to the chase view along a Bézier
//             curve defined in the ship's LOCAL frame (key C)                                      (S2 c)
//   god       free camera (mouse drag, W A S D, Q / E, Shift); on G the camera flies back along a
//             Bézier curve in the ship's local frame, then the game resumes                        (S4)
import * as THREE from 'three/webgpu';
import { Cubic, Path, BezierFollower, catmullRomVelocities } from './bezier.js';

// the two game views, as a camera position and a look-at point in the SHIP's frame (+z forward, +y up)
export const VIEWS = {
  chase:   { pos: new THREE.Vector3(0, 3.4, -13.5), look: new THREE.Vector3(0, 1.4, 30) },
  cockpit: { pos: new THREE.Vector3(0, 1.15, 1.5), look: new THREE.Vector3(0, 1.0, 60) },
};

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

export class CameraDirector {
  constructor(camera, ship, getShipVel) {
    this.cam = camera; this.ship = ship; this.shipVel = getShipVel;
    this.mode = 'start';                      // start | intro | chase | cockpit | transition | god | godReturn
    this.view = 'chase';                      // the game view chosen with C
    this.look = new THREE.Vector3();          // the point the camera looks at
    this.posF = new BezierFollower(0.55, 0.1);   // chase: position follower
    this.lookF = new BezierFollower(0.35, 0.1);  // chase: look-at follower
    this.vel = new THREE.Vector3();           // camera velocity (m/s), kept for C¹ rebuilds
    this.free = null;
    this.trans = null;                        // an active transition: { pos: Cubic, look: Cubic, t, then }
    this.introPath = null;
  }

  // ship frame → world, and the ship's velocity
  toWorld(v, out = new THREE.Vector3()) { return this.ship.localToWorld(out.copy(v)); }
  toLocal(v, out = new THREE.Vector3()) { return this.ship.worldToLocal(out.copy(v)); }
  viewWorld(name) { return [this.toWorld(VIEWS[name].pos), this.toWorld(VIEWS[name].look)]; }

  // ---------------------------------------------------------------- start screen and intro (S2 a)
  // Anchors around the ship at the start (the ship waits at the origin, nose +z towards the planet).
  startScreen() {
    this.mode = 'start';
    this.ship.updateMatrixWorld(true);
    this.anchors = [new THREE.Vector3(-16, 7, -26),     // behind-left: the ship, and the planet far ahead
                    new THREE.Vector3(-26, 3, 22),      // round to the front-left, low
                    new THREE.Vector3(20, 11, 30),      // across the nose to the right, higher
                    this.viewWorld('chase')[0]];        // ends at the chase camera position, behind the ship
    this.cam.position.copy(this.anchors[0]);
    this.look.set(0, 1, 8);
    this.cam.up.set(0, 1, 0);
    this.cam.lookAt(this.look);
  }
  startIntro() {
    const A = this.anchors, D = [2.0, 2.0, 2.0];        // equal durations: C¹ in t as well as in time
    // inner velocities Catmull–Rom style; start and end at rest (the ship waits during the intro)
    const V = catmullRomVelocities(A, D, new THREE.Vector3(), new THREE.Vector3());
    this.introPath = new Path(A, V, D);
    // the look-at point: one cubic from the ship's centre to the chase view's look point
    const [, chaseLook] = this.viewWorld('chase');
    this.introLook = new Cubic(new THREE.Vector3(0, 1, 8), new THREE.Vector3(0, 0, 0),
                               new THREE.Vector3(0, 1, 6), chaseLook, this.introPath.T);
    this.tau = 0;
    this.mode = 'intro';
  }

  // ---------------------------------------------------------------- C: switch view (S2 c)
  toggleView() {
    if (this.mode !== 'chase' && this.mode !== 'cockpit') return;
    const to = this.view === 'chase' ? 'cockpit' : 'chase';
    this.view = to;
    this.transitionTo(to, 0.9, () => this.enter(to));
  }

  // A transition in the SHIP's local frame: start where the camera is now, with its current velocity
  // relative to the ship (P1 = P0 + v·T/3: no jerk), end at the target view. Every frame the local curve
  // point is carried into the world by the ship's matrix, so the end point moves with the ship.
  transitionTo(view, T, then) {
    const p0 = this.toLocal(this.cam.position);
    const l0 = this.toLocal(this.look);
    // velocity relative to the ship, rotated into the ship's frame
    const vRel = this.vel.clone().sub(this.shipVel()).applyQuaternion(this.ship.getWorldQuaternion(new THREE.Quaternion()).invert());
    const p3 = VIEWS[view].pos, l3 = VIEWS[view].look;
    // arrive at rest relative to the ship, coming in along the line from p0 (P2 one third of the way back)
    const pos = new Cubic(p0, p0.clone().addScaledVector(vRel, T / 3), p3.clone().lerp(p0, 1 / 3), p3, T);
    const look = new Cubic(l0, l0.clone().lerp(l3, 1 / 3), l3.clone().lerp(l0, 1 / 3), l3, T);
    this.trans = { pos, look, t: 0, then };
    this.mode = 'transition';
  }

  enter(view) {
    this.mode = view;
    if (view === 'chase') {                   // the followers start from here with the camera's velocity
      this.posF.reset(this.cam.position, this.vel);
      this.lookF.reset(this.look, this.vel);
    }
  }

  // ---------------------------------------------------------------- G: God mode (S4)
  startGod() {
    const dir = new THREE.Vector3();
    this.cam.getWorldDirection(dir);
    this.free = { yaw: Math.atan2(dir.x, dir.z), pitch: Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)),
                  vel: new THREE.Vector3() };
    this.cam.up.set(0, 1, 0);
    this.mode = 'god';
  }
  turnFree(dx, dy) {                          // mouse drag in pixels
    if (this.mode !== 'god') return;
    this.free.yaw -= dx * 0.004;
    this.free.pitch = THREE.MathUtils.clamp(this.free.pitch - dy * 0.004, -1.5, 1.5);
  }
  // fly back along a Bézier in the ship's frame; the game resumes when it arrives (then)
  endGod(then) {
    this.vel.copy(this.free.vel).add(this.shipVel());   // (the game is paused: the ship's velocity is not applied)
    const d = this.cam.position.distanceTo(this.toWorld(VIEWS[this.view].pos));
    const T = THREE.MathUtils.clamp(d / 40, 1.0, 3.0);
    this.free = null;
    this.transitionTo(this.view, T, () => { this.enter(this.view); then(); });
    this.mode = 'godReturn';
  }

  // ---------------------------------------------------------------- per frame
  // gameDt: game time step (0 while paused / in God mode); realDt: wall-clock step; key: held keys
  update(gameDt, realDt, key, wheel = 0) {
    const cam = this.cam, before = cam.position.clone();
    let dtUsed = gameDt;
    switch (this.mode) {
      case 'start': break;
      case 'intro': {
        this.tau += realDt; dtUsed = realDt;
        this.introPath.point(Math.min(this.tau, this.introPath.T), cam.position);
        this.introLook.point(Math.min(1, this.tau / this.introPath.T), this.look);
        if (this.tau >= this.introPath.T) this.mode = 'introDone';
        break;
      }
      case 'introDone': break;               // main.js switches to the chase view and starts the game
      case 'chase': {
        if (gameDt === 0) break;
        const v = this.shipVel();
        const [goal, goalLook] = this.viewWorld('chase');
        this.posF.update(gameDt, goal, v);   // a new curve every 0.1 s, t += dt / T
        this.lookF.update(gameDt, goalLook, v);
        cam.position.copy(this.posF.pos); this.look.copy(this.lookF.pos);
        break;
      }
      case 'cockpit': {                       // rigid: no curve needed
        const [p, l] = this.viewWorld('cockpit');
        cam.position.copy(p); this.look.copy(l);
        break;
      }
      case 'transition': case 'godReturn': {
        dtUsed = this.mode === 'godReturn' ? realDt : gameDt;
        const tr = this.trans;
        tr.t = Math.min(1, tr.t + dtUsed / tr.pos.T);              // t advances by dt / duration
        this.toWorld(tr.pos.point(tr.t, tmp), cam.position);
        this.toWorld(tr.look.point(tr.t, tmp2), this.look);
        if (tr.t >= 1) { this.trans = null; tr.then(); }
        break;
      }
      case 'god': {                           // follows the player's input, not a curve
        dtUsed = realDt;
        const { yaw, pitch } = this.free;
        const fwd = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
        const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
        const speed = key.ShiftLeft || key.ShiftRight ? 160 : 35;
        const move = new THREE.Vector3();
        if (key.KeyW) move.add(fwd);
        if (key.KeyS) move.sub(fwd);
        if (key.KeyD) move.add(right);
        if (key.KeyA) move.sub(right);
        if (key.KeyE) move.y += 1;
        if (key.KeyQ) move.y -= 1;
        if (move.lengthSq() > 0) move.normalize();
        this.free.vel.copy(move).multiplyScalar(speed);
        cam.position.addScaledVector(this.free.vel, realDt).addScaledVector(fwd, wheel);
        this.look.copy(cam.position).add(fwd);
        break;
      }
    }
    // camera "up": the cockpit banks with the ship, every other view keeps the world's up
    if (this.mode === 'cockpit') this.ship.localToWorld(cam.up.set(0, 1, 0)).sub(this.ship.getWorldPosition(tmp)).normalize();
    else cam.up.set(0, 1, 0);
    cam.lookAt(this.look);
    if (dtUsed > 0) this.vel.subVectors(cam.position, before).divideScalar(dtUsed);
  }
}
