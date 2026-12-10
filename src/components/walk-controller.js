import { CAPTURE_EYE_HEIGHT, setWalkRoom } from './walk-sky.js';

/**
 * Walk-through locomotion for the 360° tour.
 *
 * Moves the camera rig away from the panorama's capture point (the walk-sky shader turns that
 * offset into real perspective), and decides when a walk carries the viewer through a doorway.
 *
 * Inputs: phone footsteps (StepDetector), W/S keys, a headset button tap that is not on a
 * hotspot, and, on 6-DoF headsets, the viewer's real head position.
 */

const STEPS_TO_EDGE = 4; // a room is explored in about four real steps
const DOOR_CONE_DEG = 28; // how directly you must face a doorway for a walk to go through it
const DOOR_REACH_M = 1.05; // walking this close to a doorway ring carries you through
const MIN_ROOM_RADIUS = 4.5;
const MAX_ROOM_RADIUS = 10;
const SPRING_OMEGA = 7.5; // critically damped glide: ~0.5 s to settle each step
const ARRIVAL_LOCK_MS = 900;
const EYE_HEIGHT_ABOVE_RING = 1.55;

const tmpVec = new THREE.Vector3();

function doorwayFromHotspot(def) {
  const pitch = THREE.MathUtils.clamp(typeof def.pitchDeg === 'number' ? def.pitchDeg : 17, 6, 60);
  const dist = typeof def.pitchDeg === 'number'
    ? EYE_HEIGHT_ABOVE_RING / Math.tan(THREE.MathUtils.degToRad(pitch))
    : def.radius || 5;
  const rad = THREE.MathUtils.degToRad(def.angleDeg);
  return {
    target: def.target,
    label: def.label,
    angleDeg: def.angleDeg,
    dist,
    x: -Math.sin(rad) * dist,
    z: -Math.cos(rad) * dist,
  };
}

export class WalkController {
  constructor({ sceneEl, rigEl, uniforms, baseRigY, onDoorway, isBusy, onEdge }) {
    this.sceneEl = sceneEl;
    this.rigEl = rigEl;
    this.uniforms = uniforms;
    this.baseRigY = baseRigY;
    this.onDoorway = onDoorway;
    this.isBusy = isBusy || (() => false);
    this.onEdge = onEdge;

    this.rigBase = new THREE.Vector3(0, baseRigY, 0);
    this.offset = new THREE.Vector2(); // applied rig offset from the capture point
    this.target = new THREE.Vector2();
    this.velocity = new THREE.Vector2();
    this.heading = new THREE.Vector2(0, -1);
    this.doorways = [];
    this.roomRadius = 7;
    this.maxWalk = 2.4;
    this.stepLength = 0.6;
    this.manualHold = false; // true while a scripted glide drives the offset
    this.arrivedAt = 0;
    this.xrRecenterFrames = 0;
    this.stepsTaken = 0;
  }

  /** Configures the walkable area for a room from its doorway hotspots. */
  setRoom(zone, hotspotDefs) {
    this.doorways = (hotspotDefs || []).map(doorwayFromHotspot);
    const farthestDoor = this.doorways.reduce((m, d) => Math.max(m, d.dist), 0);
    const autoRadius = THREE.MathUtils.clamp(farthestDoor + 0.6, MIN_ROOM_RADIUS, MAX_ROOM_RADIUS);
    this.roomRadius = zone && typeof zone.roomRadius === 'number' ? zone.roomRadius : autoRadius;
    this.maxWalk = THREE.MathUtils.clamp(this.roomRadius * 0.42, 1.6, 2.6);
    this.stepLength = this.maxWalk / STEPS_TO_EDGE;

    setWalkRoom(this.uniforms, {
      roomRadius: this.roomRadius,
      // Real (6-DoF) walking may drift a little past the step limit before it is clamped
      maxOffset: Math.min(this.roomRadius * 0.62, this.maxWalk + 0.7),
    });

    this.offset.set(0, 0);
    this.target.set(0, 0);
    this.velocity.set(0, 0);
    this.stepsTaken = 0;
    this.manualHold = false;
    this.arrivedAt = performance.now();
    this.applyRig();
    if (this.isXR()) this.scheduleXRRecenter();
  }

  isXR() {
    return Boolean(this.sceneEl?.renderer?.xr?.isPresenting);
  }

  /** Horizontal look direction of the viewer (works for mouse, gyro, stereo and WebXR). */
  updateHeading() {
    const cam = this.sceneEl?.camera;
    if (!cam) return this.heading;
    cam.getWorldDirection(tmpVec);
    const len = Math.hypot(tmpVec.x, tmpVec.z);
    // Looking almost straight up/down: keep the last good heading
    if (len > 0.2) this.heading.set(tmpVec.x / len, tmpVec.z / len);
    return this.heading;
  }

  /** Viewer position on the floor plan, relative to the capture point. */
  viewerPosition(out = new THREE.Vector2()) {
    const cam = this.sceneEl?.camera;
    if (cam && this.isXR()) {
      cam.getWorldPosition(tmpVec);
      return out.set(tmpVec.x, tmpVec.z);
    }
    return out.copy(this.offset);
  }

  findDoorAhead(pos, heading) {
    const cosCone = Math.cos(THREE.MathUtils.degToRad(DOOR_CONE_DEG));
    let best = null;
    for (const door of this.doorways) {
      const dx = door.x - pos.x;
      const dz = door.z - pos.y;
      const dist = Math.hypot(dx, dz);
      if (dist < 1e-3) continue;
      const facing = (dx * heading.x + dz * heading.y) / dist;
      if (facing < cosCone) continue;
      if (!best || dist < best.distNow) best = { ...door, distNow: dist };
    }
    return best;
  }

  canMove() {
    return !this.isBusy() && !this.manualHold && performance.now() - this.arrivedAt > ARRIVAL_LOCK_MS;
  }

  /**
   * One footstep. Forward steps toward a doorway carry you through it once you reach it,
   * or once the room's walkable edge is reached while facing it.
   */
  step(direction = 1) {
    if (!this.canMove()) return false;
    const heading = this.updateHeading();
    const sign = direction >= 0 ? 1 : -1;

    const pos = this.viewerPosition();
    // Plan from where the current glide will settle, so quick steps add up smoothly
    const planned = this.target.clone();
    const next = planned.clone().addScaledVector(heading, this.stepLength * sign);

    if (sign > 0) {
      const door = this.findDoorAhead(pos, heading);
      if (door) {
        const lead = new THREE.Vector2(pos.x, pos.y).addScaledVector(heading, this.stepLength);
        const distAfter = Math.hypot(door.x - lead.x, door.z - lead.y);
        if (distAfter <= DOOR_REACH_M || next.length() > this.maxWalk + 1e-3) {
          this.walkThrough(door, heading);
          return true;
        }
      }
    }

    if (next.length() > this.maxWalk) {
      next.setLength(this.maxWalk);
      if (next.distanceTo(planned) < this.stepLength * 0.25) {
        this.bump(heading);
        return false;
      }
    }

    this.target.copy(next);
    this.stepsTaken += sign;
    return true;
  }

  /** Soft "you're at the edge" nudge: lean forward a few centimetres and settle back. */
  bump(heading) {
    const rest = this.target.clone();
    this.target.addScaledVector(heading, 0.1);
    clearTimeout(this.bumpTimer);
    this.bumpTimer = setTimeout(() => this.target.copy(rest), 150);
    if (typeof this.onEdge === 'function') this.onEdge();
  }

  walkThrough(door, heading) {
    if (typeof this.onDoorway !== 'function') return;
    const angleDeg = THREE.MathUtils.radToDeg(Math.atan2(-heading.x, -heading.y));
    this.onDoorway(door, angleDeg);
  }

  /** Back to the capture point of the current room. */
  recenter() {
    if (this.isBusy()) return;
    this.target.set(0, 0);
    this.stepsTaken = 0;
    if (this.isXR()) this.scheduleXRRecenter();
  }

  /** Scripted motion (room transition glides) drives the offset directly. */
  holdAt(x, z) {
    this.manualHold = true;
    this.offset.set(x, z);
    this.target.set(x, z);
    this.velocity.set(0, 0);
    this.applyRig();
  }

  release() {
    this.manualHold = false;
  }

  /**
   * WebXR: snap-turn the world around the viewer's head (the remote's "turn" button).
   * The rig pivots, then shifts so the head stays exactly where it was.
   */
  turnXR(deg) {
    const rig = this.rigEl?.object3D;
    const cam = this.sceneEl?.camera;
    if (!rig || !cam) return;
    const before = new THREE.Vector3();
    const after = new THREE.Vector3();
    cam.getWorldPosition(before);
    rig.rotation.y += THREE.MathUtils.degToRad(deg);
    rig.updateMatrixWorld(true);
    cam.getWorldPosition(after);
    this.rigBase.x -= after.x - before.x;
    this.rigBase.z -= after.z - before.z;
    this.applyRig();
  }

  getOffset() {
    return this.offset.clone();
  }

  /** WebXR: shift the rig so the viewer's real head sits on the capture point at eye height. */
  scheduleXRRecenter(frames = 6) {
    this.xrRecenterFrames = frames;
  }

  recenterXRNow() {
    const cam = this.sceneEl?.camera;
    if (!cam) return;
    cam.getWorldPosition(tmpVec);
    const wantX = this.offset.x;
    const wantZ = this.offset.y;
    this.rigBase.x -= tmpVec.x - wantX;
    this.rigBase.z -= tmpVec.z - wantZ;
    this.rigBase.y -= tmpVec.y - CAPTURE_EYE_HEIGHT;
    this.applyRig();
  }

  onEnterXR() {
    this.scheduleXRRecenter(10);
  }

  onExitXR() {
    this.rigBase.set(0, this.baseRigY, 0);
    this.applyRig();
  }

  applyRig() {
    const rig = this.rigEl?.object3D;
    if (!rig) return;
    rig.position.set(
      this.rigBase.x + this.offset.x,
      this.isXR() ? this.rigBase.y : this.baseRigY,
      this.rigBase.z + this.offset.y
    );
  }

  tick(dtMs) {
    const dt = Math.min(Math.max(dtMs / 1000, 0), 0.05);

    if (this.xrRecenterFrames > 0) {
      this.xrRecenterFrames -= 1;
      if (this.xrRecenterFrames === 0 && this.isXR()) this.recenterXRNow();
    }

    if (!this.manualHold && dt > 0) {
      // Critically damped spring: smooth start and stop, no overshoot
      const w = SPRING_OMEGA;
      const ax = w * w * (this.target.x - this.offset.x) - 2 * w * this.velocity.x;
      const az = w * w * (this.target.y - this.offset.y) - 2 * w * this.velocity.y;
      this.velocity.x += ax * dt;
      this.velocity.y += az * dt;
      this.offset.x += this.velocity.x * dt;
      this.offset.y += this.velocity.y * dt;
      if (
        Math.abs(this.target.x - this.offset.x) < 1e-4 &&
        Math.abs(this.target.y - this.offset.y) < 1e-4 &&
        this.velocity.lengthSq() < 1e-8
      ) {
        this.offset.copy(this.target);
        this.velocity.set(0, 0);
      }
      this.applyRig();
    }

    // 6-DoF headsets: physically walking up to a doorway also carries you through it
    if (this.isXR() && this.xrRecenterFrames === 0 && this.canMove()) {
      const pos = this.viewerPosition();
      const dist = pos.length();
      if (dist > 0.6) {
        const dir = pos.clone().divideScalar(dist);
        const heading = this.updateHeading();
        const door = this.findDoorAhead(pos, heading);
        if (
          door &&
          dir.dot(heading) > 0.5 &&
          (door.distNow <= DOOR_REACH_M * 0.85 || dist >= this.maxWalk)
        ) {
          this.walkThrough(door, heading);
        }
      }
    }
  }
}
