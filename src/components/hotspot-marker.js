const LABEL_TEXTURE_CACHE = new Map();

/**
 * Generates (and caches) a crisp high-DPI canvas texture for floating 3D step pill labels.
 */
function createLabelTexture(labelText) {
  if (LABEL_TEXTURE_CACHE.has(labelText)) {
    return LABEL_TEXTURE_CACHE.get(labelText);
  }
  const dpr = 2;
  const width = 560;
  const height = 112;
  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = height * dpr;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const padX = 10;
  const padY = 12;
  const pillW = width - padX * 2;
  const pillH = height - padY * 2;
  const radius = pillH / 2;

  const drawPill = () => {
    ctx.beginPath();
    ctx.moveTo(padX + radius, padY);
    ctx.lineTo(padX + pillW - radius, padY);
    ctx.arcTo(padX + pillW, padY, padX + pillW, padY + radius, radius);
    ctx.arcTo(padX + pillW, padY + pillH, padX + pillW - radius, padY + pillH, radius);
    ctx.lineTo(padX + radius, padY + pillH);
    ctx.arcTo(padX, padY + pillH, padX, padY + pillH - radius, radius);
    ctx.arcTo(padX, padY, padX + radius, padY, radius);
    ctx.closePath();
  };

  // Matte black translucent glass pill
  drawPill();
  ctx.fillStyle = 'rgba(11, 11, 12, 0.86)';
  ctx.fill();

  // Subtle brushed gold border
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.78)';
  ctx.stroke();

  // Crisp label typography
  const text = labelText.toUpperCase();
  ctx.font = '500 24px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const textWidth = ctx.measureText(text).width;
  const centerY = height / 2 + 1;

  ctx.fillStyle = '#FAF7F2';
  ctx.fillText(text, width / 2 - 12, centerY);

  ctx.fillStyle = '#D4AF37';
  ctx.font = '600 24px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('→', width / 2 + textWidth / 2 + 10, centerY - 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;

  const result = { texture, aspect: width / height };
  LABEL_TEXTURE_CACHE.set(labelText, result);
  return result;
}

/**
 * Registers custom A-Frame components for:
 * 1. `vyomi-gaze-ring`: animates the golden 1500ms fuse progress ring in VR mode
 *    (a JioDive / Cardboard button tap clicks instantly via main.js `triggerGazeClick`)
 * 2. `vyomi-hotspot`: manages floor step ring hover glow/scale and walkable glide click
 */
export function registerHotspotComponents() {
  if (typeof AFRAME === 'undefined') return;

  if (!AFRAME.components['vyomi-gaze-ring']) {
    AFRAME.registerComponent('vyomi-gaze-ring', {
      schema: {
        duration: { type: 'number', default: 1500 },
        ring: { type: 'selector', default: '#vr-gaze-progress' },
        track: { type: 'selector', default: '#vr-gaze-track' },
        dot: { type: 'selector', default: '#vr-gaze-dot' },
      },

      init() {
        this.isFusing = false;
        this.fuseStart = 0;
        this.lastAngle = -1;
        this.dotMesh = null;

        const applyRenderOrder = () => {
          [this.data.dot, this.data.track, this.data.ring].forEach((el, idx) => {
            const mesh = el?.getObject3D('mesh');
            if (mesh) {
              mesh.renderOrder = 1000 + idx;
            }
          });
        };
        applyRenderOrder();
        [this.data.dot, this.data.track, this.data.ring].forEach((el) => {
          if (el) el.addEventListener('object3dset', applyRenderOrder);
        });

        const setDotOpacity = (opacity) => {
          if (!this.data.dot) return;
          if (!this.dotMesh) {
            this.dotMesh = this.data.dot.getObject3D('mesh') || null;
          }
          if (this.dotMesh && this.dotMesh.material) {
            this.dotMesh.material.opacity = opacity;
          } else {
            this.data.dot.setAttribute('material', 'opacity', opacity);
          }
        };

        this.onFusing = () => {
          this.isFusing = true;
          this.fuseStart = performance.now();
          this.lastAngle = -1;
          setDotOpacity(0.98);
          if (this.data.track) {
            this.data.track.setAttribute('visible', true);
          }
          if (this.data.ring) {
            this.data.ring.setAttribute('visible', true);
          }
        };

        this.resetFuse = () => {
          this.isFusing = false;
          this.lastAngle = -1;
          setDotOpacity(0.45);
          if (this.data.track) {
            this.data.track.setAttribute('visible', false);
          }
          if (this.data.ring) {
            this.data.ring.setAttribute('visible', false);
            this.data.ring.setAttribute('geometry', 'thetaLength', 0.001);
          }
        };

        this.el.addEventListener('fusing', this.onFusing);
        this.el.addEventListener('mouseleave', this.resetFuse);
        this.el.addEventListener('click', this.resetFuse);
        this.el.addEventListener('vyomi-gaze-reset', this.resetFuse);
      },

      remove() {
        this.el.removeEventListener('fusing', this.onFusing);
        this.el.removeEventListener('mouseleave', this.resetFuse);
        this.el.removeEventListener('click', this.resetFuse);
        this.el.removeEventListener('vyomi-gaze-reset', this.resetFuse);
      },

      tick() {
        if (!this.isFusing || !this.data.ring) return;
        const elapsed = performance.now() - this.fuseStart;
        const progress = Math.min(elapsed / this.data.duration, 1);
        const angle = Math.max(0.001, progress * 360);
        if (Math.abs(angle - this.lastAngle) >= 0.5 || progress >= 1) {
          this.lastAngle = angle;
          this.data.ring.setAttribute('geometry', 'thetaLength', angle);
        }
      },
    });
  }

  if (!AFRAME.components['vyomi-hotspot']) {
    AFRAME.registerComponent('vyomi-hotspot', {
      schema: {
        target: { type: 'string' },
        label: { type: 'string' },
        angleDeg: { type: 'number', default: 0 },
      },

      init() {
        this.hovered = false;
        this.currentScale = 1;
        this.targetScale = 1;
        this.currentLabelY = 0.38;
        this.targetLabelY = 0.38;
        this.pulsePhase = Math.random() * Math.PI * 2;

        this.ringsGroup = this.el.querySelector('.step-rings');
        this.pulseRing = this.el.querySelector('.step-pulse');
        this.outerWhiteRing = this.el.querySelector('.step-white-ring');
        this.innerGoldRing = this.el.querySelector('.step-gold-ring');
        this.labelPlane = this.el.querySelector('.step-label');
        this.hitTargets = Array.from(this.el.querySelectorAll('.clickable'));

        this.pulseMesh = null;
        this.whiteRingMesh = null;
        this.goldRingMesh = null;

        const syncMeshes = () => {
          if (this.pulseRing && !this.pulseMesh) {
            this.pulseMesh = this.pulseRing.getObject3D('mesh') || null;
          }
          if (this.outerWhiteRing && !this.whiteRingMesh) {
            this.whiteRingMesh = this.outerWhiteRing.getObject3D('mesh') || null;
          }
          if (this.innerGoldRing && !this.goldRingMesh) {
            this.goldRingMesh = this.innerGoldRing.getObject3D('mesh') || null;
          }
        };
        syncMeshes();
        if (this.pulseRing) this.pulseRing.addEventListener('object3dset', syncMeshes);
        if (this.outerWhiteRing) this.outerWhiteRing.addEventListener('object3dset', syncMeshes);
        if (this.innerGoldRing) this.innerGoldRing.addEventListener('object3dset', syncMeshes);

        const onEnter = () => {
          this.hovered = true;
          this.targetScale = 1.24;
          this.targetLabelY = 0.48;
          document.body.classList.add('is-hotspot-hover');
          syncMeshes();
          if (this.whiteRingMesh && this.whiteRingMesh.material) {
            this.whiteRingMesh.material.opacity = 1;
          }
          if (this.goldRingMesh && this.goldRingMesh.material) {
            this.goldRingMesh.material.color.set('#F2D57E');
            this.goldRingMesh.material.opacity = 1;
          }
        };

        const onLeave = () => {
          this.hovered = false;
          this.targetScale = 1;
          this.targetLabelY = 0.38;
          document.body.classList.remove('is-hotspot-hover');
          syncMeshes();
          if (this.whiteRingMesh && this.whiteRingMesh.material) {
            this.whiteRingMesh.material.opacity = 0.88;
          }
          if (this.goldRingMesh && this.goldRingMesh.material) {
            this.goldRingMesh.material.color.set('#D4AF37');
            this.goldRingMesh.material.opacity = 0.94;
          }
        };

        const onClick = () => {
          const scene = this.el.sceneEl;
          const inVR = scene && scene.is('vr-mode');
          if (!inVR && window.__vyomiWasDragging) {
            return;
          }
          if (typeof window.__vyomiNavigateToZone === 'function') {
            document.body.classList.remove('is-hotspot-hover');
            window.__vyomiNavigateToZone(this.data.target, {
              angleDeg: this.data.angleDeg,
            });
          }
        };

        for (const hit of this.hitTargets) {
          hit.addEventListener('mouseenter', onEnter);
          hit.addEventListener('mouseleave', onLeave);
          hit.addEventListener('click', onClick);
        }

        this._cleanup = () => {
          for (const hit of this.hitTargets) {
            hit.removeEventListener('mouseenter', onEnter);
            hit.removeEventListener('mouseleave', onLeave);
            hit.removeEventListener('click', onClick);
          }
        };
      },

      remove() {
        document.body.classList.remove('is-hotspot-hover');
        if (this._cleanup) this._cleanup();
      },

      tick(time, timeDelta) {
        if (!timeDelta) return;
        const dt = Math.min(timeDelta / 1000, 0.05);
        const alpha = 1 - Math.exp(-14 * dt);

        // Smooth hover scale on concentric floor rings
        this.currentScale += (this.targetScale - this.currentScale) * alpha;
        if (this.ringsGroup) {
          this.ringsGroup.object3D.scale.setScalar(this.currentScale);
        }

        // Subtle label lift on hover
        this.currentLabelY += (this.targetLabelY - this.currentLabelY) * alpha;
        if (this.labelPlane) {
          this.labelPlane.object3D.position.y = this.currentLabelY;
        }

        // Subtle Matterport-style ripple pulse along the floor plane
        if (this.pulseRing) {
          if (!this.pulseMesh) {
            this.pulseMesh = this.pulseRing.getObject3D('mesh') || null;
          }
          const cycle = ((time * 0.001 + this.pulsePhase) % 2.6) / 2.6;
          const scale = 1 + cycle * 0.45;
          const opacity = this.hovered ? 0.55 * (1 - cycle) : 0.34 * (1 - cycle);
          this.pulseRing.object3D.scale.setScalar(scale);
          if (this.pulseMesh && this.pulseMesh.material) {
            this.pulseMesh.material.opacity = Math.max(0.015, opacity);
          }
        }
      },
    });
  }
}

/**
 * Builds a sleek, flat circular Matterport-style floor "step" ring at y = 0.05m
 * with concentric white & brushed gold rings and a clean floating pill label just above it.
 */
const EYE_HEIGHT_ABOVE_RING = 1.55; // camera rig y (1.6m) minus ring y (0.05m)
const REFERENCE_RADIUS = 5.0; // distance at which the ring geometry is authored 1:1

export function createHotspotEntity({ target, label, angleDeg, pitchDeg, radius = 5.0 }) {
  // Doorway placement: derive the floor distance from where the threshold sits below the horizon.
  if (typeof pitchDeg === 'number') {
    const clampedPitch = THREE.MathUtils.clamp(pitchDeg, 6, 60);
    radius = EYE_HEIGHT_ABOVE_RING / Math.tan(THREE.MathUtils.degToRad(clampedPitch));
  }
  // Scale with distance so a far doorway ring looks the same size as a near one.
  const scale = radius / REFERENCE_RADIUS;

  const rad = THREE.MathUtils.degToRad(angleDeg);
  const x = -Math.sin(rad) * radius;
  const z = -Math.cos(rad) * radius;
  const y = 0.05;

  const root = document.createElement('a-entity');
  root.setAttribute('position', `${x.toFixed(3)} ${y} ${z.toFixed(3)}`);
  root.setAttribute('rotation', `0 ${angleDeg} 0`);
  root.setAttribute('scale', `${scale.toFixed(3)} ${scale.toFixed(3)} ${scale.toFixed(3)}`);
  root.setAttribute(
    'vyomi-hotspot',
    `target: ${target}; label: ${label}; angleDeg: ${angleDeg}`
  );

  // Invisible floor raycast hit disc (generous for both mouse & 1.5s VR gaze)
  const floorHit = document.createElement('a-circle');
  floorHit.classList.add('clickable');
  floorHit.setAttribute('radius', '0.78');
  floorHit.setAttribute('rotation', '-90 0 0');
  floorHit.setAttribute('position', '0 0.02 0');
  floorHit.setAttribute(
    'material',
    'shader: flat; opacity: 0; transparent: true; depthWrite: false; side: double'
  );
  root.appendChild(floorHit);

  // Invisible upright hit plane behind the label pill so hovering/gazing the label also activates the step
  const labelHit = document.createElement('a-plane');
  labelHit.classList.add('clickable');
  labelHit.setAttribute('width', '1.5');
  labelHit.setAttribute('height', '0.48');
  labelHit.setAttribute('position', '0 0.38 0.02');
  labelHit.setAttribute(
    'material',
    'shader: flat; opacity: 0; transparent: true; depthWrite: false; side: double'
  );
  root.appendChild(labelHit);

  // Flat concentric white-and-gold floor rings (tilted flat along XZ floor plane)
  const ringsGroup = document.createElement('a-entity');
  ringsGroup.classList.add('step-rings');
  ringsGroup.setAttribute('rotation', '-90 0 0');

  // Subtle dark frosted floor pad for high contrast against light marble or dark turf
  const floorPad = document.createElement('a-circle');
  floorPad.setAttribute('radius', '0.35');
  floorPad.setAttribute('segments', '48');
  floorPad.setAttribute('position', '0 0 0.002');
  floorPad.setAttribute(
    'material',
    'shader: flat; color: #0B0B0C; opacity: 0.42; transparent: true; depthWrite: false'
  );
  ringsGroup.appendChild(floorPad);

  // Outer breathing gold halo ripple
  const pulseRing = document.createElement('a-ring');
  pulseRing.classList.add('step-pulse');
  pulseRing.setAttribute('radius-inner', '0.35');
  pulseRing.setAttribute('radius-outer', '0.39');
  pulseRing.setAttribute('segments-theta', '56');
  pulseRing.setAttribute('position', '0 0 0.004');
  pulseRing.setAttribute(
    'material',
    'shader: flat; color: #D4AF37; opacity: 0.34; transparent: true; depthWrite: false'
  );
  ringsGroup.appendChild(pulseRing);

  // Outer crisp white concentric ring
  const whiteRing = document.createElement('a-ring');
  whiteRing.classList.add('step-white-ring');
  whiteRing.setAttribute('radius-inner', '0.28');
  whiteRing.setAttribute('radius-outer', '0.33');
  whiteRing.setAttribute('segments-theta', '56');
  whiteRing.setAttribute('position', '0 0 0.008');
  whiteRing.setAttribute(
    'material',
    'shader: flat; color: #FAF7F2; opacity: 0.88; transparent: true; depthWrite: false'
  );
  ringsGroup.appendChild(whiteRing);

  // Inner brushed gold concentric ring
  const goldRing = document.createElement('a-ring');
  goldRing.classList.add('step-gold-ring');
  goldRing.setAttribute('radius-inner', '0.165');
  goldRing.setAttribute('radius-outer', '0.215');
  goldRing.setAttribute('segments-theta', '48');
  goldRing.setAttribute('position', '0 0 0.012');
  goldRing.setAttribute(
    'material',
    'shader: flat; color: #D4AF37; opacity: 0.94; transparent: true; depthWrite: false'
  );
  ringsGroup.appendChild(goldRing);

  // Center subtle glowing cream core dot
  const centerDot = document.createElement('a-circle');
  centerDot.setAttribute('radius', '0.06');
  centerDot.setAttribute('segments', '32');
  centerDot.setAttribute('position', '0 0 0.016');
  centerDot.setAttribute(
    'material',
    'shader: flat; color: #FAF7F2; opacity: 0.92; transparent: true; depthWrite: false'
  );
  ringsGroup.appendChild(centerDot);

  root.appendChild(ringsGroup);

  // Clean floating pill label just above the floor marker, tilted gently toward eye-level
  const { texture, aspect } = createLabelTexture(label);
  const labelHeight = 0.28;
  const labelWidth = labelHeight * aspect;
  const labelPlane = document.createElement('a-plane');
  labelPlane.classList.add('step-label');
  labelPlane.setAttribute('width', labelWidth.toFixed(3));
  labelPlane.setAttribute('height', labelHeight.toFixed(3));
  labelPlane.setAttribute('position', '0 0.38 0.01');
  labelPlane.setAttribute('rotation', '-16 0 0');
  labelPlane.setAttribute(
    'material',
    'shader: flat; transparent: true; alphaTest: 0.01; depthWrite: false'
  );

  const applyLabelTexture = () => {
    const mesh = labelPlane.getObject3D('mesh');
    if (mesh && mesh.material && mesh.material.map !== texture) {
      mesh.material.map = texture;
      mesh.material.needsUpdate = true;
    }
  };
  labelPlane.addEventListener('loaded', applyLabelTexture);
  labelPlane.addEventListener('object3dset', applyLabelTexture);
  root.appendChild(labelPlane);

  return root;
}
