/**
 * Real-footstep detector for a phone worn in a Cardboard / VR Box headset.
 *
 * Every footstep sends a short up-then-down bounce through the body to the head. We:
 *  1. Track gravity with a slow low-pass filter, so the "up" axis is known however the
 *     phone is mounted, and project the remaining (linear) acceleration onto it.
 *  2. Smooth that vertical signal, then look for a full bounce: a peak above an adaptive
 *     threshold followed shortly by a dip below zero.
 *  3. Reject what is not walking: fast head turns or nods (gyro gate), sharp knocks while
 *     adjusting the headset (spike gate), and a settle period after entering VR.
 *  4. Hold the first bounce of a walk until a second one confirms it, so a single knock never
 *     moves you; a confirmed walk then releases both steps.
 */

const SETTLE_MS = 1500;
const GRAVITY_TAU_S = 0.6;
const SIGNAL_TAU_S = 0.045;
const MIN_STEP_INTERVAL_MS = 280;
const MAX_PEAK_TO_DIP_MS = 520;
const CONFIRM_WINDOW_MS = 1500;
const WALK_TIMEOUT_MS = 1800;
const TURN_GATE_DEG_S = 110;
const TURN_GATE_HOLD_MS = 320;
const SPIKE_LIMIT = 11;
const MIN_THRESHOLD = 0.85;
const MAX_THRESHOLD = 2.2;

export class StepDetector {
  constructor({ onStep } = {}) {
    this.onStep = onStep;
    this.running = false;
    this.handleMotion = this.handleMotion.bind(this);
    this.reset();
  }

  static isSupported() {
    return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
  }

  reset() {
    this.gravity = null;
    this.signal = 0;
    this.lastT = 0;
    this.startedAt = 0;
    this.phase = 'idle'; // idle -> rising (peak seen) -> idle when the dip completes a bounce
    this.peakValue = 0;
    this.peakAt = 0;
    this.lastStepAt = 0;
    this.pendingAt = 0; // unconfirmed first bounce of a walk
    this.walking = false;
    this.turnGateUntil = 0;
    this.avgPeak = 2.0;
  }

  start() {
    if (this.running || !StepDetector.isSupported()) return;
    this.reset();
    this.running = true;
    this.startedAt = performance.now();
    window.addEventListener('devicemotion', this.handleMotion);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    window.removeEventListener('devicemotion', this.handleMotion);
  }

  handleMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) return;

    const now = performance.now();
    const dt = this.lastT ? Math.min(Math.max((now - this.lastT) / 1000, 0.004), 0.1) : 0.016;
    this.lastT = now;

    if (!this.gravity) {
      this.gravity = { x: a.x, y: a.y, z: a.z };
      return;
    }

    // 1. Gravity (the "up" axis in device coordinates) by slow low-pass
    const kG = 1 - Math.exp(-dt / GRAVITY_TAU_S);
    const g = this.gravity;
    g.x += (a.x - g.x) * kG;
    g.y += (a.y - g.y) * kG;
    g.z += (a.z - g.z) * kG;
    const gLen = Math.hypot(g.x, g.y, g.z);
    if (gLen < 6) return;

    const lx = a.x - g.x;
    const ly = a.y - g.y;
    const lz = a.z - g.z;
    const vertical = (lx * g.x + ly * g.y + lz * g.z) / gLen;
    const total = Math.hypot(lx, ly, lz);

    // 2. Smooth the vertical bounce
    const kS = 1 - Math.exp(-dt / SIGNAL_TAU_S);
    this.signal += (vertical - this.signal) * kS;
    const s = this.signal;

    // 3. Gates: settling in, head turns/nods, knocks
    const rr = e.rotationRate;
    if (rr) {
      const turnRate = Math.hypot(rr.alpha || 0, rr.beta || 0, rr.gamma || 0);
      if (turnRate > TURN_GATE_DEG_S) this.turnGateUntil = now + TURN_GATE_HOLD_MS;
    }
    if (now - this.startedAt < SETTLE_MS || total > SPIKE_LIMIT || now < this.turnGateUntil) {
      this.phase = 'idle';
      return;
    }

    if (this.walking && now - this.lastStepAt > WALK_TIMEOUT_MS) this.walking = false;
    if (this.pendingAt && now - this.pendingAt > CONFIRM_WINDOW_MS) this.pendingAt = 0;

    const threshold = Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, this.avgPeak * 0.45));

    // 4. Bounce state machine: peak above threshold, then dip below -threshold * 0.35
    if (this.phase === 'idle') {
      if (s > threshold && now - this.lastStepAt > MIN_STEP_INTERVAL_MS) {
        this.phase = 'rising';
        this.peakValue = s;
        this.peakAt = now;
      }
      return;
    }

    if (s > this.peakValue) {
      this.peakValue = s;
      this.peakAt = now;
    }
    if (now - this.peakAt > MAX_PEAK_TO_DIP_MS) {
      this.phase = 'idle';
      return;
    }
    if (s < -threshold * 0.35) {
      this.phase = 'idle';
      this.registerBounce(now, this.peakValue);
    }
  }

  registerBounce(now, peak) {
    this.avgPeak = this.avgPeak * 0.75 + Math.min(peak, 6) * 0.25;
    this.lastStepAt = now;

    if (this.walking) {
      this.emit(1);
      return;
    }
    if (this.pendingAt) {
      // Second bounce confirms a real walk: release both steps
      this.pendingAt = 0;
      this.walking = true;
      this.emit(2);
      return;
    }
    this.pendingAt = now;
  }

  emit(count) {
    if (typeof this.onStep === 'function') this.onStep(count);
  }
}

/**
 * iOS 13+ asks once for "Motion & Orientation" access. Both requests must start inside the
 * same user gesture, so they are fired together without awaiting in between.
 */
export async function requestMotionPermissions() {
  const requests = [];
  if (
    typeof DeviceMotionEvent !== 'undefined' &&
    typeof DeviceMotionEvent.requestPermission === 'function'
  ) {
    requests.push(DeviceMotionEvent.requestPermission().catch(() => 'denied'));
  }
  if (
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission === 'function'
  ) {
    requests.push(DeviceOrientationEvent.requestPermission().catch(() => 'denied'));
  }
  if (!requests.length) return 'granted';
  const results = await Promise.all(requests);
  return results.every((r) => r === 'granted') ? 'granted' : 'denied';
}
