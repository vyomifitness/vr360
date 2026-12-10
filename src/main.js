import { ZONES, ZONE_MAP, HOTSPOTS_BY_ZONE } from './data/zones.js';
import { registerSmoothLookComponent } from './components/smooth-look.js';
import {
  registerHotspotComponents,
  createHotspotEntity,
} from './components/hotspot-marker.js';
import { StereoVRController } from './components/stereo-vr.js';
import { createWalkUniforms, installWalkSky } from './components/walk-sky.js';
import { WalkController } from './components/walk-controller.js';
import { StepDetector, requestMotionPermissions } from './components/step-detector.js';
import { HeadsetCaption } from './components/headset-caption.js';
import { setupHeadsetLink } from './remote/headset-link.js';

// Register A-Frame custom components immediately
registerSmoothLookComponent();
registerHotspotComponents();

const GLIDE_OUT_DURATION_MS = 550;
const REVEAL_DURATION_MS = 450;
const BASE_FOV = 98;
const GLIDE_IN_FOV = 62;
const REVEAL_START_FOV = 76;
const VR_OPTICAL_FOV = 106;
const DOLLY_DISTANCE = 1.15;
const BASE_RIG_Y = 1.6;
const ARRIVAL_COOLDOWN_MS = 1500;
const KEY_WALK_CADENCE_MS = 520;
const EDGE_TOAST_COOLDOWN_MS = 6000;

// The tour opens on the first room in ZONES (the Feature Wall)
const START_ZONE_ID = ZONES[0].id;

const state = {
  currentZoneId: START_ZONE_ID,
  isTransitioning: false,
  tourEntered: false,
  inVR: false,
};

window.__vyomiTourLocked = true;

// DOM References
const sceneEl = document.getElementById('vyomi-scene');
const assetsEl = document.getElementById('vyomi-assets');
const skyEl = document.getElementById('sky');
const hotspotContainer = document.getElementById('hotspot-container');
const cameraRigEl = document.getElementById('camera-rig');
const mouseCursorEl = document.getElementById('mouse-cursor');
const vrGazeCursorEl = document.getElementById('vr-gaze-cursor');
const vrFadeSphereEl = document.getElementById('vr-fade-sphere');
const vrComfortVignetteEl = document.getElementById('vr-comfort-vignette');

const comfortVignetteEl = document.getElementById('comfort-vignette');
const fadeOverlay = document.getElementById('fade-overlay');
const welcomeOverlay = document.getElementById('welcome-overlay');
const loaderBar = document.getElementById('loader-progress-bar');
const loaderPercent = document.getElementById('loader-percent');
const loaderStatus = document.getElementById('loader-status');
const loaderTrack = document.querySelector('.loader-track');
const enterTourBtn = document.getElementById('enter-tour-btn');

const hudEl = document.getElementById('hud');
const hudZoneIndex = document.getElementById('hud-zone-index');
const hudZoneTitle = document.getElementById('hud-zone-title');
const hudZoneSubtitle = document.getElementById('hud-zone-subtitle');
const switcherCurrentName = document.getElementById('switcher-current-name');
const roomPillsContainer = document.getElementById('room-pills');
const prevZoneBtn = document.getElementById('prev-zone-btn');
const nextZoneBtn = document.getElementById('next-zone-btn');
const enterVrBtn = document.getElementById('enter-vr-btn');
const exitVrBtn = document.getElementById('exit-vr-btn');
const vrOverlayEl = document.getElementById('vr-overlay');
const vrCalibrateBtn = document.getElementById('vr-calibrate-btn');
const vrCalibrationPanel = document.getElementById('vr-calibration-panel');
const vrCalResetBtn = document.getElementById('vr-cal-reset');
const vrIpdSlider = document.getElementById('vr-ipd-slider');
const vrIpdValue = document.getElementById('vr-ipd-value');
const vrFovSlider = document.getElementById('vr-fov-slider');
const vrFovValue = document.getElementById('vr-fov-value');
const hudToast = document.getElementById('hud-toast');
const vrRecenterBtn = document.getElementById('vr-recenter-btn');
const remoteBtn = document.getElementById('remote-btn');
const remotePanel = document.getElementById('remote-panel');

let toastTimer = null;
let stereoVR = null; // split-screen phone VR (set up in the VR mode setup)
function showToast(message, durationMs = 3400) {
  if (!hudToast) return;
  hudToast.textContent = message;
  hudToast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    hudToast.classList.remove('is-visible');
  }, durationMs);
}

let gazeCooldownTimer = null;

/**
 * Generates a soft peripheral radial-gradient comfort vignette texture for WebGL/VR.
 */
function setupVrComfortVignette() {
  if (!vrComfortVignetteEl) return;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const cx = size / 2;
  const grad = ctx.createRadialGradient(cx, cx, size * 0.2, cx, cx, size * 0.5);
  grad.addColorStop(0, 'rgba(11, 11, 12, 0)');
  grad.addColorStop(0.55, 'rgba(11, 11, 12, 0.25)');
  grad.addColorStop(0.82, 'rgba(11, 11, 12, 0.78)');
  grad.addColorStop(1, 'rgba(11, 11, 12, 0.96)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;

  const applyTex = () => {
    const mesh = vrComfortVignetteEl.getObject3D('mesh');
    if (mesh && mesh.material) {
      mesh.material.map = tex;
      mesh.material.needsUpdate = true;
    }
  };
  applyTex();
  vrComfortVignetteEl.addEventListener('loaded', applyTex);
  vrComfortVignetteEl.addEventListener('object3dset', applyTex);
}

/**
 * Animates the in-scene WebXR fade sphere and peripheral comfort vignette opacity cleanly.
 */
function animateVrTransitionVisuals(fromOpacity, toOpacity, durationMs) {
  return new Promise((resolve) => {
    const fadeMesh = vrFadeSphereEl?.getObject3D('mesh');
    const vigMesh = vrComfortVignetteEl?.getObject3D('mesh');

    if (vrFadeSphereEl) vrFadeSphereEl.setAttribute('visible', 'true');
    if (vrComfortVignetteEl) vrComfortVignetteEl.setAttribute('visible', 'true');

    const startTime = performance.now();

    function step(now) {
      const elapsed = now - startTime;
      const t = Math.min(elapsed / durationMs, 1);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const current = fromOpacity + (toOpacity - fromOpacity) * eased;

      if (fadeMesh && fadeMesh.material) {
        fadeMesh.material.opacity = current;
      } else if (vrFadeSphereEl) {
        vrFadeSphereEl.setAttribute('material', 'opacity', current);
      }

      // Vignette peaks gently ahead of the black fade for comfort
      const vigOpacity = Math.min(0.95, current * 1.15);
      if (vigMesh && vigMesh.material) {
        vigMesh.material.opacity = vigOpacity;
      } else if (vrComfortVignetteEl) {
        vrComfortVignetteEl.setAttribute('material', 'opacity', vigOpacity);
      }

      if (t < 1) {
        requestAnimationFrame(step);
      } else {
        if (toOpacity <= 0.001) {
          if (vrFadeSphereEl) vrFadeSphereEl.setAttribute('visible', 'false');
          if (vrComfortVignetteEl) vrComfortVignetteEl.setAttribute('visible', 'false');
        }
        resolve();
      }
    }

    requestAnimationFrame(step);
  });
}

// The reticle is drawn 10m ahead for comfortable stereo convergence, so its ray origin is
// pulled back +10m to the eye. (A-Frame's `cursor` resets origin on init, so re-apply it here.)
const GAZE_RAY_ORIGIN = { x: 0, y: 0, z: 10 };

function setGazeRaycasterEnabled(enabled) {
  if (!vrGazeCursorEl) return;
  vrGazeCursorEl.setAttribute('raycaster', {
    enabled: Boolean(enabled),
    origin: GAZE_RAY_ORIGIN,
    direction: { x: 0, y: 0, z: -1 },
  });
  if (!enabled) {
    vrGazeCursorEl.emit('vyomi-gaze-reset');
  }
}

function scheduleGazeCooldownUnlock() {
  clearTimeout(gazeCooldownTimer);
  setGazeRaycasterEnabled(false);
  gazeCooldownTimer = setTimeout(() => {
    if (state.inVR && !state.isTransitioning) {
      setGazeRaycasterEnabled(true);
    }
  }, ARRIVAL_COOLDOWN_MS);
}

/**
 * Returns the `.clickable` floor step the VR gaze reticle is currently resting on, if any.
 */
function getGazeTargetHotspot() {
  const raycaster = vrGazeCursorEl?.components?.raycaster;
  if (!raycaster || !raycaster.data?.enabled) return null;
  const hit = (raycaster.intersectedEls || []).find(
    (el) => el && el.isConnected && el.classList?.contains('clickable')
  );
  return hit || null;
}

/**
 * JioDive / Cardboard physical button (taps the screen), Enter / Space, or WebXR `select`:
 * if the gaze dot is on a floor step, click it instantly instead of waiting for the 1.5s fuse;
 * anywhere else, take one step forward (for viewers who cannot walk around).
 */
let lastHeadsetTriggerAt = 0;
function triggerGazeClick() {
  if (!state.inVR || state.isTransitioning) return false;
  const now = performance.now();
  // touchstart + pointerdown both fire for a single physical press; collapse them
  if (now - lastHeadsetTriggerAt < 350) return false;
  lastHeadsetTriggerAt = now;
  const target = getGazeTargetHotspot();
  if (!target) {
    // Not looking at a doorway ring: the button takes one step forward instead
    walk?.step(1);
    return true;
  }
  vrGazeCursorEl.emit('vyomi-gaze-reset');
  target.emit('click', { cursorEl: vrGazeCursorEl, intersectedEl: target }, true);
  return true;
}

function setupHeadsetButtonTrigger() {
  const isVrUiTarget = (target) =>
    target instanceof Element &&
    Boolean(target.closest('.vr-icon-btn, .vr-calibration-panel'));

  const onPress = (e) => {
    if (!state.inVR || isVrUiTarget(e.target)) return;
    // A tap outside the open settings panel just dismisses it
    if (vrCalibrationPanel && !vrCalibrationPanel.hidden) {
      vrCalibrationPanel.hidden = true;
      vrCalibrateBtn?.setAttribute('aria-expanded', 'false');
      return;
    }
    triggerGazeClick();
  };

  window.addEventListener('touchstart', onPress, { passive: true, capture: true });
  window.addEventListener('pointerdown', onPress, { capture: true });

  window.addEventListener('keydown', (e) => {
    if (!state.inVR || e.repeat) return;
    if (e.key !== 'Enter' && e.key !== ' ' && e.code !== 'Space') return;
    if (isVrUiTarget(e.target) || e.target instanceof HTMLInputElement) return;
    if (triggerGazeClick()) e.preventDefault();
  });

  // Native WebXR controllers / Cardboard viewer button
  sceneEl.addEventListener('enter-vr', () => {
    const session = sceneEl.renderer?.xr?.getSession?.();
    if (session && !session.__vyomiSelectBound) {
      session.__vyomiSelectBound = true;
      session.addEventListener('select', () => triggerGazeClick());
    }
  });
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextAnimationFrames(count = 2) {
  return new Promise((resolve) => {
    let remaining = count;
    const tick = () => {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * Builds the 3D hotspots for the active room at eye-level (1.6m).
 */
function renderHotspotsForZone(zoneId) {
  if (!hotspotContainer) return;
  while (hotspotContainer.firstChild) {
    hotspotContainer.removeChild(hotspotContainer.firstChild);
  }

  const definitions = HOTSPOTS_BY_ZONE[zoneId] || [];
  for (const def of definitions) {
    const hotspotEl = createHotspotEntity(def);
    hotspotContainer.appendChild(hotspotEl);
  }
}

/**
 * Updates HUD labels and active bottom room-switcher pills.
 */
function updateHudForZone(zoneId) {
  const index = ZONES.findIndex((z) => z.id === zoneId);
  const zone = ZONE_MAP[zoneId];
  if (!zone || index === -1) return;

  const formattedIndex = String(index + 1).padStart(2, '0');
  const formattedTotal = String(ZONES.length).padStart(2, '0');

  hudZoneIndex.textContent = `${formattedIndex} / ${formattedTotal}`;
  hudZoneTitle.textContent = zone.name;
  hudZoneSubtitle.textContent = zone.subtitle;
  switcherCurrentName.textContent = zone.name;

  const pills = roomPillsContainer.querySelectorAll('.room-pill');
  pills.forEach((pill) => {
    const isActive = pill.dataset.zone === zoneId;
    pill.classList.toggle('is-active', isActive);
    pill.setAttribute('aria-current', isActive ? 'page' : 'false');
    if (isActive) {
      pill.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  });
}

/**
 * Applies maximum sharpness to the sky equirectangular texture: full-resolution mip chain
 * (the sky shader picks mips seam-safely with a slight sharpening bias) + max anisotropy + sRGB.
 * Mipmaps keep the 4K panoramas crisp without shimmer when a VR eye shows them smaller than
 * 1:1. The previous room's texture is freed from the GPU (it re-uploads if revisited), so
 * phones never hold more than one or two 4K panoramas in video memory.
 */
let lastSkyMap = null;

function sharpenSkyTexture() {
  if (!skyEl || !sceneEl || !sceneEl.renderer) return;
  const mesh = skyEl.getObject3D('mesh');
  const map = mesh?.material?.map;
  if (!map) return;

  if (lastSkyMap && lastSkyMap !== map) lastSkyMap.dispose();
  const firstSetup = lastSkyMap !== map;
  lastSkyMap = map;
  if (!firstSetup && map.userData.vyomiSharpened) return;

  const maxAniso = sceneEl.renderer.capabilities?.getMaxAnisotropy?.() || 16;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = maxAniso;
  map.colorSpace = THREE.SRGBColorSpace;
  map.userData.vyomiSharpened = true;
  map.needsUpdate = true;
}

/**
 * Decodes a single panorama image off the main thread before swapping textures.
 */
async function decodePanorama(zoneId) {
  const img = document.getElementById(`tex-${zoneId}`);
  if (img && typeof img.decode === 'function') {
    try {
      await img.decode();
    } catch {
      // Image remains usable from browser cache
    }
  }
}

/**
 * Runs a 60fps walkable camera dolly + FOV zoom glide without DOM/setAttribute churn.
 * The dolly moves the viewer through the re-projected room (walk-sky shader), so walls ahead
 * genuinely approach in every mode; in native WebXR the headset optics keep the FOV fixed.
 */
function animateCameraGlide({
  fromFov,
  toFov,
  fromOffsetX,
  fromOffsetZ,
  toOffsetX,
  toOffsetZ,
  durationMs,
  easing = 'inOut',
}) {
  return new Promise((resolve) => {
    const cam = sceneEl?.camera;
    const isXRPresenting = Boolean(sceneEl?.renderer?.xr?.isPresenting);

    if (!walk) {
      resolve();
      return;
    }

    const startTime = performance.now();

    function step(now) {
      const t = Math.min((now - startTime) / durationMs, 1);
      const eased =
        easing === 'out'
          ? 1 - Math.pow(1 - t, 3)
          : easing === 'in'
          ? t * t * (2.2 - 1.2 * t)
          : t < 0.5
          ? 2 * t * t
          : 1 - Math.pow(-2 * t + 2, 2) / 2;

      walk.holdAt(
        fromOffsetX + (toOffsetX - fromOffsetX) * eased,
        fromOffsetZ + (toOffsetZ - fromOffsetZ) * eased
      );

      if (!isXRPresenting && cam) {
        cam.fov = fromFov + (toFov - fromFov) * eased;
        cam.updateProjectionMatrix();
      }

      if (t < 1) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    }

    requestAnimationFrame(step);
  });
}

/**
 * Comfort-first walkable glide + crossfade room transition:
 * - 550ms smooth forward dolly (1.15m toward target) + progressive zoom (FOV 98 -> 62)
 *   plus peripheral comfort vignette & #0B0B0C crossfade so walls physically expand
 * - Swaps 360° <a-sky> & floor step rings behind the fade, resets rig to (0, 1.6, 0)
 * - Eases FOV cleanly back out (76 -> 98) over 450ms reveal + 1.5s VR gaze cooldown
 */
async function navigateToZone(targetZoneId, options = {}) {
  if (
    state.isTransitioning ||
    !ZONE_MAP[targetZoneId] ||
    targetZoneId === state.currentZoneId
  ) {
    return;
  }

  state.isTransitioning = true;
  clearTimeout(gazeCooldownTimer);
  setGazeRaycasterEnabled(false);

  const smoothLook = cameraRigEl?.components?.['vyomi-smooth-look'];
  const glideAngleRad =
    typeof options.angleDeg === 'number'
      ? THREE.MathUtils.degToRad(options.angleDeg)
      : smoothLook
      ? smoothLook.currentYaw
      : 0;

  const dirX = -Math.sin(glideAngleRad);
  const dirZ = -Math.cos(glideAngleRad);
  const startOffset = walk ? walk.getOffset() : new THREE.Vector2();

  // 1. Comfort vignette + crossfade + 550ms forward dolly (1.15m) & FOV zoom (98 -> 62)
  if (comfortVignetteEl) comfortVignetteEl.classList.add('is-active');
  fadeOverlay.classList.add('is-active');

  const vrFadeOut = state.inVR
    ? animateVrTransitionVisuals(0, 1, GLIDE_OUT_DURATION_MS)
    : Promise.resolve();

  const glideOut = animateCameraGlide({
    fromFov: BASE_FOV,
    toFov: GLIDE_IN_FOV,
    fromOffsetX: startOffset.x,
    fromOffsetZ: startOffset.y,
    toOffsetX: startOffset.x + dirX * DOLLY_DISTANCE,
    toOffsetZ: startOffset.y + dirZ * DOLLY_DISTANCE,
    durationMs: GLIDE_OUT_DURATION_MS,
    easing: 'inOut',
  });

  await Promise.all([
    waitMs(GLIDE_OUT_DURATION_MS),
    vrFadeOut,
    glideOut,
    decodePanorama(targetZoneId),
  ]);

  // 2. Swap 360° sky texture, floor step rings, center rig, and stage reveal FOV (76)
  state.currentZoneId = targetZoneId;
  skyEl.setAttribute('src', `#tex-${targetZoneId}`);
  sharpenSkyTexture();
  renderHotspotsForZone(targetZoneId);
  updateHudForZone(targetZoneId);

  // New room: back on its capture point, with its own walkable area and doorways
  walk?.setRoom(ZONE_MAP[targetZoneId], HOTSPOTS_BY_ZONE[targetZoneId]);

  if (smoothLook && !sceneEl?.renderer?.xr?.isPresenting) {
    smoothLook.setOrientation(ZONE_MAP[targetZoneId].initialYaw || 0, 0);
  }

  const cam = sceneEl?.camera;
  const isXRPresenting = Boolean(sceneEl?.renderer?.xr?.isPresenting);
  if (cam && !isXRPresenting) {
    cam.fov = REVEAL_START_FOV;
    cam.updateProjectionMatrix();
  }

  // Wait 2 animation frames so WebGL binds the new texture cleanly before revealing
  await nextAnimationFrames(2);

  // 3. Fade out comfort vignette + crossfade & ease FOV back out (76 -> 98) over 450ms
  fadeOverlay.classList.remove('is-active');
  if (comfortVignetteEl) comfortVignetteEl.classList.remove('is-active');

  const vrFadeIn = state.inVR
    ? animateVrTransitionVisuals(1, 0, REVEAL_DURATION_MS)
    : Promise.resolve();

  const glideIn = animateCameraGlide({
    fromFov: REVEAL_START_FOV,
    toFov: BASE_FOV,
    fromOffsetX: 0,
    fromOffsetZ: 0,
    toOffsetX: 0,
    toOffsetZ: 0,
    durationMs: REVEAL_DURATION_MS,
    easing: 'out',
  });

  await Promise.all([waitMs(REVEAL_DURATION_MS), vrFadeIn, glideIn]);

  walk?.release();
  state.isTransitioning = false;

  // In the headset, name the room on arrival so viewers always know where they are
  if (state.inVR) {
    const zone = ZONE_MAP[targetZoneId];
    caption?.show(zone.name, zone.subtitle);
  }

  // 4. 1.5-second arrival cooldown before re-enabling VR gaze fusing
  if (state.inVR) {
    scheduleGazeCooldownUnlock();
  }
}

window.__vyomiNavigateToZone = navigateToZone;

function stepZone(delta) {
  const idx = ZONES.findIndex((z) => z.id === state.currentZoneId);
  const nextIdx = (idx + delta + ZONES.length) % ZONES.length;
  navigateToZone(ZONES[nextIdx].id);
}

/**
 * Builds the bottom glassmorphic room-switcher pills.
 */
function buildRoomSwitcherPills() {
  const fragment = document.createDocumentFragment();
  for (const zone of ZONES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'room-pill';
    btn.dataset.zone = zone.id;
    btn.textContent = zone.shortName;
    btn.addEventListener('click', () => {
      btn.blur();
      navigateToZone(zone.id);
    });
    fragment.appendChild(btn);
  }
  roomPillsContainer.appendChild(fragment);
}

/**
 * Tracks preloading progress of all high-res textures in <a-assets>.
 */
function setupAssetPreloader() {
  const images = Array.from(assetsEl.querySelectorAll('img[id^="tex-"]'));
  const total = images.length || ZONES.length;
  let loadedCount = 0;

  const updateProgress = () => {
    const pct = Math.round((loadedCount / total) * 100);
    loaderBar.style.width = `${pct}%`;
    loaderPercent.textContent = `${pct}%`;
    loaderTrack.setAttribute('aria-valuenow', String(pct));

    if (loadedCount < total) {
      loaderStatus.textContent = `LOADING 360° ENVIRONMENTS · ${loadedCount} / ${total}`;
    } else {
      loaderStatus.textContent = `ALL ${total} ENVIRONMENTS READY`;
      enterTourBtn.disabled = false;
    }
  };

  const markLoaded = () => {
    loadedCount = Math.min(total, loadedCount + 1);
    updateProgress();
  };

  images.forEach((img) => {
    if (img.complete && img.naturalWidth > 0) {
      markLoaded();
    } else {
      img.addEventListener('load', markLoaded, { once: true });
      img.addEventListener('error', markLoaded, { once: true });
    }
  });

  // Ensure scene + assets loaded event also enables the button cleanly
  const finalizeReady = () => {
    loadedCount = total;
    updateProgress();
  };

  if (assetsEl.hasLoaded) {
    finalizeReady();
  } else {
    assetsEl.addEventListener('loaded', finalizeReady, { once: true });
  }
}

/**
 * Requests iOS Safari gyroscope permission (must be called directly inside user click)
 * and enters the interactive 360° Reception scene.
 */
async function handleEnterTour() {
  if (state.tourEntered) return;

  // Motion (footsteps) + orientation (gyro look); declined still leaves drag & keys working
  if ((await requestMotionPermissions()) === 'granted') {
    sceneEl.emit('deviceorientationpermissiongranted');
  }

  state.tourEntered = true;
  window.__vyomiTourLocked = false;
  document.body.classList.remove('is-locked');
  hudEl.setAttribute('aria-hidden', 'false');
  welcomeOverlay.classList.add('is-hidden');
  enterTourBtn.blur();
  sharpenSkyTexture();

  setTimeout(() => {
    showToast(
      AFRAME.utils.device.isMobile()
        ? 'Tap ENTER VR, put on the headset and walk a few steps to move through the club'
        : 'Hold W to walk forward · S to step back · R to return to the centre',
      5200
    );
  }, 900);
}

/**
 * Handles WebXR + Stereo Split-Screen VR Box entry & exit, toggling HUD and gaze/mouse cursors.
 */
function setupVRModeHandlers() {
  const closeCalibrationPanel = () => {
    if (vrCalibrationPanel) vrCalibrationPanel.hidden = true;
    if (vrCalibrateBtn) vrCalibrateBtn.setAttribute('aria-expanded', 'false');
  };

  const setVRState = (enteringVR, isStereoFallback = false) => {
    state.inVR = enteringVR;
    clearTimeout(gazeCooldownTimer);
    if (enteringVR) {
      stepDetector.start();
    } else {
      stepDetector.stop();
    }
    document.body.classList.toggle('in-vr', enteringVR);
    document.body.classList.toggle('in-stereo-vr', enteringVR && isStereoFallback);
    hudEl.setAttribute('aria-hidden', enteringVR ? 'true' : 'false');
    if (vrOverlayEl) {
      vrOverlayEl.setAttribute('aria-hidden', enteringVR && isStereoFallback ? 'false' : 'true');
    }
    if (!enteringVR) {
      closeCalibrationPanel();
    }

    if (isStereoFallback) {
      if (enteringVR) {
        sceneEl.addState('vr-mode');
      } else {
        sceneEl.removeState('vr-mode');
      }
    }

    if (mouseCursorEl) {
      mouseCursorEl.setAttribute('raycaster', 'enabled', !enteringVR);
    }

    if (vrGazeCursorEl) {
      vrGazeCursorEl.setAttribute('visible', enteringVR);
      if (enteringVR) {
        // Brief 1.5s cooldown on entering VR so user doesn't misfire while putting phone in headset
        scheduleGazeCooldownUnlock();
      } else {
        setGazeRaycasterEnabled(false);
      }
    }
  };

  stereoVR = new StereoVRController(sceneEl, {
    baseFov: BASE_FOV,
    opticalFov: VR_OPTICAL_FOV,
    onEnter: () => setVRState(true, true),
    onExit: () => setVRState(false, false),
  });

  // Calibration controls for Cardboard / VR Box headsets
  const syncCalibrationUI = () => {
    const presetBtns = document.querySelectorAll('.vr-cal-preset');
    presetBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.preset === stereoVR.preset);
    });
    const ipdMm = Math.round(stereoVR.eyeSep * 1000);
    if (vrIpdSlider) vrIpdSlider.value = String(ipdMm);
    if (vrIpdValue) vrIpdValue.textContent = `${ipdMm} mm`;
    const fovDeg = Math.round(stereoVR.opticalFov);
    if (vrFovSlider) vrFovSlider.value = String(fovDeg);
    if (vrFovValue) vrFovValue.textContent = `${fovDeg}°`;
  };

  if (vrCalibrateBtn && vrCalibrationPanel) {
    vrCalibrateBtn.addEventListener('click', () => {
      vrCalibrateBtn.blur();
      const willOpen = vrCalibrationPanel.hidden;
      vrCalibrationPanel.hidden = !willOpen;
      vrCalibrateBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
  }

  document.querySelectorAll('.vr-cal-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.blur();
      stereoVR.setPreset(btn.dataset.preset);
      syncCalibrationUI();
    });
  });

  if (vrIpdSlider) {
    vrIpdSlider.addEventListener('input', () => {
      const mm = Number(vrIpdSlider.value);
      stereoVR.setEyeSep(mm / 1000);
      if (vrIpdValue) vrIpdValue.textContent = `${mm} mm`;
    });
  }

  if (vrFovSlider) {
    vrFovSlider.addEventListener('input', () => {
      const fov = Number(vrFovSlider.value);
      stereoVR.setOpticalFov(fov);
      if (vrFovValue) vrFovValue.textContent = `${fov}°`;
    });
  }

  if (vrCalResetBtn) {
    vrCalResetBtn.addEventListener('click', () => {
      vrCalResetBtn.blur();
      stereoVR.resetCalibration();
      syncCalibrationUI();
    });
  }

  syncCalibrationUI();

  sceneEl.addEventListener('enter-vr', () => {
    if (!stereoVR.active) setVRState(true, false);
    if (sceneEl.renderer?.xr?.isPresenting) walk?.onEnterXR();
  });
  sceneEl.addEventListener('exit-vr', () => {
    if (!stereoVR.active) setVRState(false, false);
    walk?.onExitXR();
  });

  if (vrRecenterBtn) {
    vrRecenterBtn.addEventListener('click', () => {
      vrRecenterBtn.blur();
      walk?.recenter();
    });
  }

  if (exitVrBtn) {
    exitVrBtn.addEventListener('click', () => {
      exitVrBtn.blur();
      if (stereoVR.active) {
        stereoVR.exit();
      } else if (sceneEl.is('vr-mode')) {
        sceneEl.exitVR();
      }
    });
  }

  enterVrBtn.addEventListener('click', async () => {
    enterVrBtn.blur();

    if ((await requestMotionPermissions()) === 'granted') {
      sceneEl.emit('deviceorientationpermissiongranted');
    }

    const canNativeWebXR =
      sceneEl.hasWebXR &&
      typeof sceneEl.checkHeadsetConnected === 'function' &&
      (sceneEl.checkHeadsetConnected() || AFRAME.utils.device.isMobile());

    if (canNativeWebXR) {
      try {
        await sceneEl.enterVR();
        return;
      } catch {
        // Fall through cleanly to Stereo Split-Screen VR mode (e.g., iOS Safari VR Box)
      }
    }

    stereoVR.enter();
  });
}

/**
 * Walk-through: re-projected panoramas, footstep / key / button steps, doorway walk-through.
 */
const walkUniforms = createWalkUniforms();
let walk = null;
let lastEdgeToastAt = 0;

const stepDetector = new StepDetector({
  onStep: (count) => {
    for (let i = 0; i < count; i += 1) {
      if (!walk?.step(1) && state.isTransitioning) break;
    }
  },
});

function setupWalkThrough() {
  installWalkSky(skyEl, walkUniforms);

  walk = new WalkController({
    sceneEl,
    rigEl: cameraRigEl,
    uniforms: walkUniforms,
    baseRigY: BASE_RIG_Y,
    isBusy: () => state.isTransitioning || !state.tourEntered,
    onDoorway: (door, angleDeg) => navigateToZone(door.target, { angleDeg }),
    onEdge: () => {
      const now = performance.now();
      if (state.inVR || now - lastEdgeToastAt < EDGE_TOAST_COOLDOWN_MS) return;
      lastEdgeToastAt = now;
      showToast('Edge of this area · face a doorway and keep walking to go through');
    },
  });
  walk.setRoom(ZONE_MAP[state.currentZoneId], HOTSPOTS_BY_ZONE[state.currentZoneId]);
  window.__vyomiWalk = walk;

  if (!AFRAME.components['vyomi-walk-tick']) {
    AFRAME.registerComponent('vyomi-walk-tick', {
      tick(_t, dt) {
        walk?.tick(dt || 0);
        caption?.tick(dt || 0);
        headsetLink?.tick();
      },
    });
  }
  sceneEl.setAttribute('vyomi-walk-tick', '');

  // Keyboard: hold W to keep walking at a natural cadence, S steps back, R recentres
  let walkKeyTimer = null;
  let walkKeyDir = 0;
  const stopKeyWalk = () => {
    clearInterval(walkKeyTimer);
    walkKeyTimer = null;
    walkKeyDir = 0;
  };
  window.addEventListener('keydown', (e) => {
    if (window.__vyomiTourLocked || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'KeyR' && !e.repeat) {
      walk.recenter();
      return;
    }
    const dir = e.code === 'KeyW' ? 1 : e.code === 'KeyS' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    if (e.repeat || walkKeyDir === dir) return;
    stopKeyWalk();
    walkKeyDir = dir;
    walk.step(dir);
    walkKeyTimer = setInterval(() => walk.step(dir), KEY_WALK_CADENCE_MS);
  });
  window.addEventListener('keyup', (e) => {
    if ((e.code === 'KeyW' && walkKeyDir === 1) || (e.code === 'KeyS' && walkKeyDir === -1)) {
      stopKeyWalk();
    }
  });
  window.addEventListener('blur', stopKeyWalk);
}

/**
 * Phone remote: a second phone pairs with a 4-digit code and guides the viewer.
 */
let caption = null;
let headsetLink = null;

const _viewDir = new THREE.Vector3();

function viewerYawDeg() {
  const cam = sceneEl?.camera;
  if (!cam) return 0;
  cam.getWorldDirection(_viewDir);
  return THREE.MathUtils.radToDeg(Math.atan2(-_viewDir.x, -_viewDir.z));
}

/** Head pitch in degrees (+ = looking up), for the guide's live view */
function viewerPitchDeg() {
  const cam = sceneEl?.camera;
  if (!cam) return 0;
  cam.getWorldDirection(_viewDir);
  return THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(_viewDir.y, -1, 1)));
}

/** Horizontal field of view the viewer sees (one eye in VR) */
function viewerHfovDeg() {
  if (sceneEl?.renderer?.xr?.isPresenting) return 90;
  if (state.inVR && stereoVR?.opticalFov) return stereoVR.opticalFov;
  const cam = sceneEl?.camera;
  if (!cam) return 90;
  const vfov = THREE.MathUtils.degToRad(cam.fov);
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(vfov / 2) * cam.aspect));
}

function turnView(deg) {
  if (sceneEl?.renderer?.xr?.isPresenting) {
    walk?.turnXR(deg);
    return;
  }
  const smoothLook = cameraRigEl?.components?.['vyomi-smooth-look'];
  if (smoothLook) smoothLook.targetYaw += THREE.MathUtils.degToRad(deg);
}

function notifyViewer(message, durationMs = 3400) {
  if (state.inVR) caption?.show(message, '', durationMs);
  else showToast(message, durationMs);
}

function setupPhoneRemote() {
  caption = new HeadsetCaption(sceneEl);
  if (!remoteBtn || !remotePanel) return;

  headsetLink = setupHeadsetLink({
    getState: () => {
      const pos = walk ? walk.viewerPosition() : new THREE.Vector2();
      return {
        zone: state.currentZoneId,
        yawDeg: Math.round(viewerYawDeg()),
        pitchDeg: Math.round(viewerPitchDeg()),
        hfovDeg: Math.round(viewerHfovDeg()),
        x: +pos.x.toFixed(2),
        z: +pos.y.toFixed(2),
        roomRadius: walk ? +walk.roomRadius.toFixed(2) : 7,
        maxWalk: walk ? +walk.maxWalk.toFixed(2) : 2.4,
        inVR: state.inVR,
        tourEntered: state.tourEntered,
        transitioning: state.isTransitioning,
      };
    },
    actions: {
      goto: (zoneId) => {
        if (state.tourEntered && ZONE_MAP[zoneId]) navigateToZone(zoneId);
      },
      step: (dir) => walk?.step(dir),
      turn: (deg) => {
        if (state.tourEntered && !state.isTransitioning) turnView(deg);
      },
      recenter: () => walk?.recenter(),
      say: (text) => notifyViewer(text, 4800),
    },
    notify: (message) => notifyViewer(message),
    elements: {
      openBtn: remoteBtn,
      panel: remotePanel,
      closeBtn: document.getElementById('remote-panel-close'),
      codeEl: document.getElementById('remote-code'),
      qrEl: document.getElementById('remote-qr'),
      urlEl: document.getElementById('remote-url'),
      statusEl: document.getElementById('remote-status'),
    },
  });
}

// Initialize App
function init() {
  if (cameraRigEl && !cameraRigEl.hasAttribute('vyomi-smooth-look')) {
    cameraRigEl.setAttribute('vyomi-smooth-look', 'pitchRig: #pitch-rig');
  }
  if (vrGazeCursorEl && !vrGazeCursorEl.hasAttribute('vyomi-gaze-ring')) {
    vrGazeCursorEl.setAttribute(
      'vyomi-gaze-ring',
      'duration: 1500; ring: #vr-gaze-progress; track: #vr-gaze-track; dot: #vr-gaze-dot'
    );
  }

  setupVrComfortVignette();
  setupWalkThrough();
  setupPhoneRemote();

  buildRoomSwitcherPills();
  renderHotspotsForZone(START_ZONE_ID);
  updateHudForZone(START_ZONE_ID);
  setupAssetPreloader();
  setupVRModeHandlers();
  setupHeadsetButtonTrigger();

  // Ensure crisp full-resolution DPR, initial arrival orientation, and sky sharpness
  const applyInitialOrientation = () => {
    const smoothLook = cameraRigEl?.components?.['vyomi-smooth-look'];
    if (smoothLook && !state.tourEntered && state.currentZoneId === START_ZONE_ID) {
      smoothLook.setOrientation(ZONE_MAP[START_ZONE_ID]?.initialYaw || 0, 0);
    }
  };

  if (cameraRigEl?.components?.['vyomi-smooth-look']) {
    applyInitialOrientation();
  } else if (cameraRigEl) {
    cameraRigEl.addEventListener(
      'componentinitialized',
      (e) => {
        if (e.detail?.name === 'vyomi-smooth-look') {
          applyInitialOrientation();
        }
      },
      { once: false }
    );
  }

  const applyQualitySettings = () => {
    if (sceneEl.renderer) {
      sceneEl.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
      sceneEl.resize();
    }
    applyInitialOrientation();
    sharpenSkyTexture();
  };

  if (sceneEl.hasLoaded) {
    applyQualitySettings();
  } else {
    sceneEl.addEventListener('renderstart', applyQualitySettings, { once: true });
  }
  skyEl.addEventListener('materialtextureloaded', sharpenSkyTexture);

  enterTourBtn.addEventListener('click', handleEnterTour);
  prevZoneBtn.addEventListener('click', () => {
    prevZoneBtn.blur();
    stepZone(-1);
  });
  nextZoneBtn.addEventListener('click', () => {
    nextZoneBtn.blur();
    stepZone(1);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
