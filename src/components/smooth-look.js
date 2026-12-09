/**
 * Register custom A-Frame component for buttery-smooth 360° camera damping
 * (desktop mouse/trackpad drag inertia + smooth keyboard arrow & A/D acceleration + trackpad wheel pan)
 * while preserving native WebXR VR headset & mobile gyroscope tracking.
 */
export function registerSmoothLookComponent() {
  if (typeof AFRAME === 'undefined' || AFRAME.components['vyomi-smooth-look']) {
    return;
  }

  const MAX_PITCH = THREE.MathUtils.degToRad(80);
  const DRAG_THRESHOLD_PX = 6;

  AFRAME.registerComponent('vyomi-smooth-look', {
    schema: {
      pitchRig: { type: 'selector', default: '#pitch-rig' },
      dragSensitivity: { type: 'number', default: 0.0034 },
      wheelSensitivity: { type: 'number', default: 0.0022 },
      damping: { type: 'number', default: 10.5 },
      inertiaFriction: { type: 'number', default: 0.935 },
      arrowAccel: { type: 'number', default: 4.5 },
      arrowMaxSpeed: { type: 'number', default: 1.85 },
      arrowFriction: { type: 'number', default: 0.88 },
    },

    init() {
      this.targetYaw = 0;
      this.currentYaw = 0;
      this.targetPitch = 0;
      this.currentPitch = 0;

      this.dragVelYaw = 0;
      this.dragVelPitch = 0;
      this.keyVelYaw = 0;
      this.keyVelPitch = 0;

      this.isPointerDown = false;
      this.pointerId = null;
      this.lastX = 0;
      this.lastY = 0;
      this.totalDragDist = 0;
      this.lastMoveTime = 0;

      this.keys = {
        ArrowLeft: false,
        ArrowRight: false,
        ArrowUp: false,
        ArrowDown: false,
        KeyA: false,
        KeyD: false,
        // W / S are reserved for walking (main.js walk-through)
      };

      this.isVR = false;
      this.sceneEl = this.el.sceneEl;

      window.__vyomiWasDragging = false;
      this.dragResetTimer = null;

      this.onPointerDown = this.onPointerDown.bind(this);
      this.onPointerMove = this.onPointerMove.bind(this);
      this.onPointerUp = this.onPointerUp.bind(this);
      this.onWheel = this.onWheel.bind(this);
      this.onKeyDown = this.onKeyDown.bind(this);
      this.onKeyUp = this.onKeyUp.bind(this);
      this.onEnterVR = this.onEnterVR.bind(this);
      this.onExitVR = this.onExitVR.bind(this);
      this.onBlur = this.onBlur.bind(this);

      // Listen directly on the scene element so pointer drag always works immediately
      this.sceneEl.addEventListener('pointerdown', this.onPointerDown, { passive: true });
      this.sceneEl.addEventListener('wheel', this.onWheel, { passive: false });
      window.addEventListener('pointermove', this.onPointerMove, { passive: true });
      window.addEventListener('pointerup', this.onPointerUp, { passive: true });
      window.addEventListener('pointercancel', this.onPointerUp, { passive: true });

      window.addEventListener('keydown', this.onKeyDown, { capture: true });
      window.addEventListener('keyup', this.onKeyUp, { capture: true });
      window.addEventListener('blur', this.onBlur);
      this.sceneEl.addEventListener('enter-vr', this.onEnterVR);
      this.sceneEl.addEventListener('exit-vr', this.onExitVR);
    },

    remove() {
      this.sceneEl.removeEventListener('pointerdown', this.onPointerDown);
      this.sceneEl.removeEventListener('wheel', this.onWheel);
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('pointerup', this.onPointerUp);
      window.removeEventListener('pointercancel', this.onPointerUp);
      window.removeEventListener('keydown', this.onKeyDown, { capture: true });
      window.removeEventListener('keyup', this.onKeyUp, { capture: true });
      window.removeEventListener('blur', this.onBlur);
      this.sceneEl.removeEventListener('enter-vr', this.onEnterVR);
      this.sceneEl.removeEventListener('exit-vr', this.onExitVR);
    },

    onEnterVR() {
      // Only lock manual drag/pitch when a native WebXR headset session is presenting;
      // in Stereo Split-Screen preview on laptop/mobile, keep smooth look active!
      const isXRPresenting = Boolean(this.sceneEl.renderer?.xr?.isPresenting);
      this.isVR = isXRPresenting;
      if (isXRPresenting) {
        this.isPointerDown = false;
        this.dragVelYaw = 0;
        this.dragVelPitch = 0;
        this.keyVelYaw = 0;
        this.keyVelPitch = 0;
        this.targetPitch = 0;
        this.currentPitch = 0;
        if (this.data.pitchRig) {
          this.data.pitchRig.object3D.rotation.x = 0;
        }
      }
    },

    onExitVR() {
      this.isVR = false;
    },

    onBlur() {
      this.isPointerDown = false;
      for (const k of Object.keys(this.keys)) {
        this.keys[k] = false;
      }
    },

    onPointerDown(e) {
      if (this.isVR || e.button === 2) return;
      if (window.__vyomiTourLocked) return;
      if (
        e.target &&
        e.target.closest &&
        e.target.closest('.hud, #welcome-overlay, .vr-icon-btn, .vr-calibration-panel')
      ) {
        return;
      }

      this.isPointerDown = true;
      this.pointerId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.totalDragDist = 0;
      this.lastMoveTime = performance.now();
      this.dragVelYaw = 0;
      this.dragVelPitch = 0;
      window.__vyomiWasDragging = false;
      if (this.sceneEl.canvas) {
        this.sceneEl.canvas.classList.add('is-grabbing');
      }
    },

    onPointerMove(e) {
      if (!this.isPointerDown || e.pointerId !== this.pointerId || this.isVR) return;

      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;

      this.totalDragDist += Math.hypot(dx, dy);
      if (this.totalDragDist > DRAG_THRESHOLD_PX) {
        window.__vyomiWasDragging = true;
      }

      const sens = this.data.dragSensitivity;
      const dYaw = dx * sens;
      const dPitch = dy * sens;

      this.targetYaw += dYaw;
      this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + dPitch, -MAX_PITCH, MAX_PITCH);

      const now = performance.now();
      const dtSec = Math.max((now - this.lastMoveTime) / 1000, 0.008);
      this.lastMoveTime = now;

      const instantVelYaw = THREE.MathUtils.clamp(dYaw / dtSec, -5.5, 5.5);
      const instantVelPitch = THREE.MathUtils.clamp(dPitch / dtSec, -3.5, 3.5);
      this.dragVelYaw = this.dragVelYaw * 0.4 + instantVelYaw * 0.6;
      this.dragVelPitch = this.dragVelPitch * 0.4 + instantVelPitch * 0.6;
    },

    onPointerUp(e) {
      if (!this.isPointerDown || e.pointerId !== this.pointerId) return;
      this.isPointerDown = false;
      this.pointerId = null;

      if (this.sceneEl.canvas) {
        this.sceneEl.canvas.classList.remove('is-grabbing');
      }

      if (performance.now() - this.lastMoveTime > 85) {
        this.dragVelYaw = 0;
        this.dragVelPitch = 0;
      }

      if (window.__vyomiWasDragging) {
        clearTimeout(this.dragResetTimer);
        this.dragResetTimer = setTimeout(() => {
          window.__vyomiWasDragging = false;
        }, 80);
      }
    },

    onWheel(e) {
      if (this.isVR || window.__vyomiTourLocked) return;
      e.preventDefault();

      const sens = this.data.wheelSensitivity;
      if (Math.abs(e.deltaX) > 0.5) {
        this.targetYaw -= e.deltaX * sens;
      } else {
        this.targetYaw -= e.deltaY * sens * 0.85;
      }
    },

    onKeyDown(e) {
      if (window.__vyomiTourLocked) return;
      const key = e.key in this.keys ? e.key : e.code in this.keys ? e.code : null;
      if (!key) return;

      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      this.keys[key] = true;
      e.preventDefault();
    },

    onKeyUp(e) {
      const key = e.key in this.keys ? e.key : e.code in this.keys ? e.code : null;
      if (key) {
        this.keys[key] = false;
      }
    },

    setOrientation(yawDeg = 0, pitchDeg = 0) {
      const yawRad = THREE.MathUtils.degToRad(yawDeg);
      const pitchRad = THREE.MathUtils.clamp(
        THREE.MathUtils.degToRad(pitchDeg),
        -MAX_PITCH,
        MAX_PITCH
      );
      this.targetYaw = yawRad;
      this.currentYaw = yawRad;
      this.targetPitch = pitchRad;
      this.currentPitch = pitchRad;
      this.dragVelYaw = 0;
      this.dragVelPitch = 0;
      this.keyVelYaw = 0;
      this.keyVelPitch = 0;

      this.el.object3D.rotation.y = yawRad;
      if (this.data.pitchRig && !this.isVR) {
        this.data.pitchRig.object3D.rotation.x = pitchRad;
      }
    },

    tick(_time, timeDelta) {
      if (!timeDelta || this.isVR) return;
      const dt = Math.min(timeDelta / 1000, 0.05);

      const leftHeld = this.keys.ArrowLeft || this.keys.KeyA;
      const rightHeld = this.keys.ArrowRight || this.keys.KeyD;
      const upHeld = this.keys.ArrowUp;
      const downHeld = this.keys.ArrowDown;

      const yawInput = (leftHeld ? 1 : 0) - (rightHeld ? 1 : 0);
      const pitchInput = (upHeld ? 1 : 0) - (downHeld ? 1 : 0);

      if (yawInput !== 0) {
        this.keyVelYaw = THREE.MathUtils.clamp(
          this.keyVelYaw + yawInput * this.data.arrowAccel * dt,
          -this.data.arrowMaxSpeed,
          this.data.arrowMaxSpeed
        );
      } else {
        this.keyVelYaw *= Math.pow(this.data.arrowFriction, dt * 60);
        if (Math.abs(this.keyVelYaw) < 0.001) this.keyVelYaw = 0;
      }

      if (pitchInput !== 0) {
        this.keyVelPitch = THREE.MathUtils.clamp(
          this.keyVelPitch + pitchInput * this.data.arrowAccel * 0.85 * dt,
          -this.data.arrowMaxSpeed * 0.75,
          this.data.arrowMaxSpeed * 0.75
        );
      } else {
        this.keyVelPitch *= Math.pow(this.data.arrowFriction, dt * 60);
        if (Math.abs(this.keyVelPitch) < 0.001) this.keyVelPitch = 0;
      }

      this.targetYaw += this.keyVelYaw * dt;
      this.targetPitch = THREE.MathUtils.clamp(
        this.targetPitch + this.keyVelPitch * dt,
        -MAX_PITCH,
        MAX_PITCH
      );

      // Inertial glide after pointer drag release
      if (!this.isPointerDown) {
        if (Math.abs(this.dragVelYaw) > 0.002 || Math.abs(this.dragVelPitch) > 0.002) {
          this.targetYaw += this.dragVelYaw * dt;
          this.targetPitch = THREE.MathUtils.clamp(
            this.targetPitch + this.dragVelPitch * dt,
            -MAX_PITCH,
            MAX_PITCH
          );
          const friction = Math.pow(this.data.inertiaFriction, dt * 60);
          this.dragVelYaw *= friction;
          this.dragVelPitch *= friction;
        } else {
          this.dragVelYaw = 0;
          this.dragVelPitch = 0;
        }
      }

      // Exponential frame-rate-independent damping
      const alpha = 1 - Math.exp(-this.data.damping * dt);
      this.currentYaw += (this.targetYaw - this.currentYaw) * alpha;
      this.currentPitch += (this.targetPitch - this.currentPitch) * alpha;

      this.el.object3D.rotation.y = this.currentYaw;
      if (this.data.pitchRig) {
        this.data.pitchRig.object3D.rotation.x = this.currentPitch;
      }
    },
  });
}
