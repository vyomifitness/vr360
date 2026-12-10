import { PANORAMA_ASSETS } from 'virtual:panoramas';

/**
 * "What the viewer sees" mirror for the guide's phone.
 *
 * Renders the same equirectangular panorama the headset shows, looking in the viewer's head
 * direction (yaw + pitch) with their field of view. The headset only reports its pose a few
 * times a second, so the view eases toward each new pose to stay smooth. Uses plain WebGL2,
 * so the remote page stays light (no 3D engine download).
 */

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vNdc;
void main() {
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vNdc;
out vec4 outColor;
uniform sampler2D uTex;
uniform sampler2D uPrev;
uniform float uMix;      // 0 = previous room, 1 = current room
uniform float uYaw;      // radians, + = turned left (tour convention)
uniform float uPitch;    // radians, + = looking up
uniform vec2 uTan;       // tan(half fov): horizontal, vertical
const float PI = 3.14159265359;

vec4 sampleEquirect(sampler2D tex, vec3 d) {
  float yaw = atan(-d.x, -d.z);
  float elev = asin(clamp(d.y, -1.0, 1.0));
  float u = 0.5 - yaw / (2.0 * PI);
  float v = 0.5 - elev / PI;
  // Pick derivatives from whichever u parameterisation is continuous here, so mip selection
  // doesn't produce a visible line where the panorama wraps around.
  float uA = fract(u);
  float uB = fract(u + 0.5) - 0.5;
  vec2 dxA = vec2(dFdx(uA), dFdx(v)), dyA = vec2(dFdy(uA), dFdy(v));
  vec2 dxB = vec2(dFdx(uB), dFdx(v)), dyB = vec2(dFdy(uB), dFdy(v));
  bool useB = abs(dxA.x) + abs(dyA.x) > abs(dxB.x) + abs(dyB.x);
  return textureGrad(tex, vec2(uA, v), useB ? dxB : dxA, useB ? dyB : dyA);
}

void main() {
  vec3 fwd = vec3(-sin(uYaw) * cos(uPitch), sin(uPitch), -cos(uYaw) * cos(uPitch));
  vec3 right = normalize(vec3(cos(uYaw), 0.0, -sin(uYaw)));
  vec3 up = cross(right, fwd);
  vec3 d = normalize(fwd + right * vNdc.x * uTan.x + up * vNdc.y * uTan.y);
  vec4 cur = sampleEquirect(uTex, d);
  vec4 prev = sampleEquirect(uPrev, d);
  outColor = mix(prev, cur, uMix);
}`;

const MAX_TEX_WIDTH = 4096;

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export function createLiveView(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false });
  if (!gl) return null;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const loc = (n) => gl.getUniformLocation(prog, n);
  const uTex = loc('uTex');
  const uPrev = loc('uPrev');
  const uMix = loc('uMix');
  const uYaw = loc('uYaw');
  const uPitch = loc('uPitch');
  const uTan = loc('uTan');
  gl.uniform1i(uTex, 0);
  gl.uniform1i(uPrev, 1);

  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');

  const makeTexture = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([11, 11, 12, 255]));
    return t;
  };
  const uploadImage = (tex, img) => {
    let source = img;
    if (img.naturalWidth > MAX_TEX_WIDTH) {
      const c = document.createElement('canvas');
      c.width = MAX_TEX_WIDTH;
      c.height = MAX_TEX_WIDTH / 2;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      source = c;
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  };

  let curTex = makeTexture();
  let prevTex = makeTexture();
  let currentZone = null;
  let loadToken = 0;
  const imageCache = new Map();
  let mix = 1;

  // Pose: target (from the headset) and the smoothed pose we draw
  const target = { yaw: 0, pitch: 0, hfov: 90 };
  const shown = { yaw: 0, pitch: 0, hfov: 90 };
  let hasPose = false;
  let raf = 0;
  let lastT = 0;
  let visible = true;
  let onReady = null;

  const loadImage = (zone) => {
    if (imageCache.has(zone)) return imageCache.get(zone);
    const src = PANORAMA_ASSETS[zone];
    const p = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
    imageCache.set(zone, p);
    p.catch(() => imageCache.delete(zone));
    return p;
  };

  const setZone = async (zone) => {
    if (!zone || zone === currentZone || !PANORAMA_ASSETS[zone]) return;
    currentZone = zone;
    const token = ++loadToken;
    let img;
    try {
      img = await loadImage(zone);
    } catch {
      if (token === loadToken) currentZone = null; // allow a retry on the next update
      return;
    }
    if (token !== loadToken) return;
    // Previous room becomes the fade-from texture
    [prevTex, curTex] = [curTex, prevTex];
    uploadImage(curTex, img);
    mix = 0;
    onReady?.(zone);
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (w && h && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const frame = (t) => {
    raf = 0;
    const dt = Math.min(0.1, lastT ? (t - lastT) / 1000 : 0.016);
    lastT = t;
    resize();

    // Ease toward the reported pose; frame-rate independent (about 90% of the way in 0.25 s)
    const k = 1 - Math.exp(-dt * 9);
    shown.yaw = wrapAngle(shown.yaw + wrapAngle(target.yaw - shown.yaw) * k);
    shown.pitch += (target.pitch - shown.pitch) * k;
    shown.hfov += (target.hfov - shown.hfov) * k;
    mix = Math.min(1, mix + dt / 0.45);

    const aspect = canvas.width / Math.max(1, canvas.height);
    const tanH = Math.tan((shown.hfov * Math.PI) / 360);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, curTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, prevTex);
    gl.uniform1f(uMix, mix * mix * (3 - 2 * mix));
    gl.uniform1f(uYaw, shown.yaw);
    gl.uniform1f(uPitch, shown.pitch);
    gl.uniform2f(uTan, tanH, tanH / aspect);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const settled =
      mix >= 1 &&
      Math.abs(wrapAngle(target.yaw - shown.yaw)) < 0.001 &&
      Math.abs(target.pitch - shown.pitch) < 0.001 &&
      Math.abs(target.hfov - shown.hfov) < 0.05;
    if (visible && !settled) raf = requestAnimationFrame(frame);
  };

  const kick = () => {
    if (!raf && visible) {
      lastT = 0;
      raf = requestAnimationFrame(frame);
    }
  };

  // Only animate while the panel is on screen
  const io = new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    if (visible) kick();
  });
  io.observe(canvas);
  window.addEventListener('resize', kick);

  return {
    /** state: the headset's broadcast ({zone, yawDeg, pitchDeg, hfovDeg}) */
    update(state) {
      if (!state) return;
      setZone(state.zone).then(kick);
      target.yaw = ((state.yawDeg || 0) * Math.PI) / 180;
      target.pitch = ((state.pitchDeg || 0) * Math.PI) / 180;
      // Horizontal field of view of one eye / the phone screen; the guide's panel keeps it
      target.hfov = Math.min(110, Math.max(50, state.hfovDeg || 90));
      if (!hasPose) {
        hasPose = true;
        Object.assign(shown, target);
      }
      kick();
    },
    onRoomReady(cb) {
      onReady = cb;
    },
    preload(zone) {
      if (PANORAMA_ASSETS[zone]) loadImage(zone).catch(() => {});
    },
  };
}
