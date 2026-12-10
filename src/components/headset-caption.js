/**
 * Floating caption inside the headset view (room names on arrival, messages from a remote).
 *
 * DOM overlays are invisible in WebXR and land between the eyes in split-screen VR, so the
 * caption is a real 3D panel attached to the camera, 2.4 m ahead and slightly below eye level,
 * where both eyes converge on it comfortably.
 */

const CANVAS_W = 1280;
const CANVAS_H = 300;
const DISTANCE = 2.4;
const WIDTH_M = 1.9;
const FADE_MS = 380;

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitFont(ctx, text, weight, size, family, maxWidth) {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    s -= 2;
  } while (s > 18);
  return s;
}

export class HeadsetCaption {
  constructor(sceneEl) {
    this.sceneEl = sceneEl;
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;

    const height = WIDTH_M * (CANVAS_H / CANVAS_W);
    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH_M, height), this.material);
    this.mesh.position.set(0, -0.32, -DISTANCE);
    this.mesh.renderOrder = 2000;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;

    this.opacity = 0;
    this.targetOpacity = 0;
    this.hideTimer = null;
    this.attached = false;
  }

  attach() {
    const cam = this.sceneEl?.camera;
    if (!cam || this.attached) return Boolean(this.attached);
    cam.add(this.mesh);
    this.attached = true;
    return true;
  }

  draw(title, subtitle) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    const pad = 14;
    roundedRect(ctx, pad, pad, CANVAS_W - pad * 2, CANVAS_H - pad * 2, 44);
    ctx.fillStyle = 'rgba(11, 11, 12, 0.84)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(212, 175, 55, 0.8)';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxText = CANVAS_W - 140;
    const hasSub = Boolean(subtitle);

    const serif = '"Cormorant Garamond", Georgia, serif';
    fitFont(ctx, title, '600', hasSub ? 104 : 112, serif, maxText);
    ctx.fillStyle = '#FAF7F2';
    ctx.fillText(title, CANVAS_W / 2, hasSub ? CANVAS_H * 0.42 : CANVAS_H / 2);

    if (hasSub) {
      const sans = '"Plus Jakarta Sans", -apple-system, "Segoe UI", sans-serif';
      const sub = subtitle.toUpperCase();
      fitFont(ctx, sub, '500', 38, sans, maxText);
      ctx.fillStyle = '#D4AF37';
      ctx.fillText(sub, CANVAS_W / 2, CANVAS_H * 0.72);
    }
    this.texture.needsUpdate = true;
  }

  show(title, subtitle = '', durationMs = 3200) {
    if (!this.attach()) return;
    const render = () => this.draw(title, subtitle);
    render();
    // Canvas text only uses a web font once that exact face is loaded: load it, then redraw
    if (document.fonts?.load) {
      Promise.all([
        document.fonts.load('600 104px "Cormorant Garamond"'),
        document.fonts.load('500 38px "Plus Jakarta Sans"'),
      ])
        .then(render)
        .catch(() => {});
    }

    this.mesh.visible = true;
    this.targetOpacity = 1;
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hide(), durationMs);
  }

  hide() {
    this.targetOpacity = 0;
  }

  /** Driven by the scene's frame loop (window rAF can pause during immersive WebXR). */
  tick(dtMs) {
    if (this.opacity === this.targetOpacity) return;
    const stepAmt = Math.max(0, dtMs) / FADE_MS;
    if (this.opacity < this.targetOpacity) this.opacity = Math.min(this.targetOpacity, this.opacity + stepAmt);
    else this.opacity = Math.max(this.targetOpacity, this.opacity - stepAmt);
    // Smoothstep for a softer fade than linear
    this.material.opacity = this.opacity * this.opacity * (3 - 2 * this.opacity);
    if (this.opacity === 0) this.mesh.visible = false;
  }
}
