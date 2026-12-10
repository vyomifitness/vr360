import { ZONES, ZONE_MAP, HOTSPOTS_BY_ZONE } from '../data/zones.js';
import { joinChannel, isRemoteConfigured, isValidCode } from './channel.js';
import { createLiveView } from './live-view.js';

/**
 * The guide's phone: pairs with a headset by code, then sends commands and shows where the
 * viewer is (room, position and facing direction) on a live map.
 */

const EYE_HEIGHT_ABOVE_RING = 1.55;
const CODE_KEY = 'vyomi-remote-last-code';
const SAY_PRESETS = [
  'Welcome to VYOMI',
  'Look straight ahead',
  'Turn around',
  'Walk forward slowly',
  'Stop here',
  'Look down at the gold ring',
];

const $ = (id) => document.getElementById(id);
const pairView = $('pair-view');
const controlView = $('control-view');
const pairForm = $('pair-form');
const codeInput = $('code-input');
const pairBtn = $('pair-btn');
const pairError = $('pair-error');
const disconnectBtn = $('disconnect-btn');
const linkStatus = $('link-status');
const modeBadge = $('mode-badge');
const roomName = $('room-name');
const roomSub = $('room-sub');
const mapCanvas = $('room-map');
const roomGrid = $('room-grid');
const sayChips = $('say-chips');
const sayForm = $('say-form');
const sayInput = $('say-input');
const liveCanvas = $('live-view');
const liveBadge = $('live-badge');
const liveCaption = $('live-caption');
const liveEmpty = $('live-empty');

let liveView = null;
try {
  liveView = createLiveView(liveCanvas);
} catch (err) {
  console.warn('[remote] live view unavailable', err);
}
if (!liveView) liveEmpty.textContent = "This phone's browser can't show the live view.";

let link = null;
let headsetOnline = false;
let viewer = null; // last state from the headset
let lastStateAt = 0;
let doorHitAreas = [];

/* ---------------------------------------------------------------- helpers */

function haptic(ms = 12) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

function doorwaysFor(zoneId) {
  return (HOTSPOTS_BY_ZONE[zoneId] || []).map((def) => {
    const pitch = Math.min(60, Math.max(6, def.pitchDeg ?? 17));
    const dist = EYE_HEIGHT_ABOVE_RING / Math.tan((pitch * Math.PI) / 180);
    const rad = (def.angleDeg * Math.PI) / 180;
    return {
      target: def.target,
      label: (ZONE_MAP[def.target]?.shortName || def.label).toUpperCase(),
      x: -Math.sin(rad) * dist,
      z: -Math.cos(rad) * dist,
    };
  });
}

function setStatus(text, tone) {
  linkStatus.textContent = text;
  linkStatus.dataset.tone = tone;
}

function send(cmd) {
  if (!link) return;
  haptic();
  link.send('cmd', cmd);
}

/* ---------------------------------------------------------------- views */

function buildRoomGrid() {
  const frag = document.createDocumentFragment();
  for (const zone of ZONES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'room-btn';
    btn.dataset.zone = zone.id;
    btn.textContent = zone.shortName;
    btn.addEventListener('click', () => send({ type: 'goto', zone: zone.id }));
    frag.appendChild(btn);
  }
  roomGrid.appendChild(frag);
}

function buildSayChips() {
  for (const text of SAY_PRESETS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = text;
    chip.addEventListener('click', () => send({ type: 'say', text }));
    sayChips.appendChild(chip);
  }
}

function renderViewer() {
  const zone = viewer ? ZONE_MAP[viewer.zone] : null;
  roomName.textContent = zone ? zone.name : 'Waiting for the headset…';
  roomSub.textContent = zone ? zone.subtitle : '';
  modeBadge.hidden = !viewer?.inVR;
  renderLiveView();
  for (const btn of roomGrid.children) {
    btn.classList.toggle('is-active', Boolean(viewer) && btn.dataset.zone === viewer.zone);
  }
  drawMap();
}

const DIRECTION_NAMES = ['ahead', 'ahead-left', 'left', 'behind-left', 'behind', 'behind-right', 'right', 'ahead-right'];

function renderLiveView() {
  const active = Boolean(viewer && viewer.tourEntered && liveView);
  liveEmpty.hidden = active;
  liveCanvas.classList.toggle('is-active', active);
  const fresh = performance.now() - lastStateAt < 6000;
  liveBadge.dataset.state = active && fresh && headsetOnline ? 'live' : 'idle';
  if (!active) {
    liveCaption.textContent = '';
    return;
  }
  liveView.update(viewer);
  const zone = ZONE_MAP[viewer.zone];
  const pitch = viewer.pitchDeg ?? 0;
  const look = pitch > 25 ? ' · looking up' : pitch < -30 ? ' · looking down' : '';
  liveCaption.textContent = `${zone?.shortName || ''}${viewer.transitioning ? ' · moving…' : look}`;
}

function updateLinkStatus() {
  const fresh = performance.now() - lastStateAt < 6000;
  liveBadge.dataset.state = liveView && viewer?.tourEntered && headsetOnline && fresh ? 'live' : 'idle';
  if (!link) setStatus('Connecting…', 'idle');
  else if (!headsetOnline) setStatus('Headset not connected · check the code', 'warn');
  else if (viewer && !viewer.tourEntered) setStatus('Connected · waiting for the viewer to enter the tour', 'idle');
  else setStatus(fresh ? 'Connected to headset' : 'Connected · waiting for updates', 'ok');
}

/* ---------------------------------------------------------------- map */

function drawMap() {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const cssW = mapCanvas.clientWidth || 300;
  const cssH = mapCanvas.clientHeight || 220;
  if (mapCanvas.width !== Math.round(cssW * dpr) || mapCanvas.height !== Math.round(cssH * dpr)) {
    mapCanvas.width = Math.round(cssW * dpr);
    mapCanvas.height = Math.round(cssH * dpr);
  }
  const ctx = mapCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  doorHitAreas = [];
  if (!viewer) return;

  const doors = doorwaysFor(viewer.zone);
  const radius = viewer.roomRadius || 7;
  const extent = Math.max(radius, ...doors.map((d) => Math.hypot(d.x, d.z) + 0.8));
  const cx = cssW / 2;
  const cy = cssH / 2;
  const scale = (Math.min(cssW, cssH) / 2 - 18) / extent;
  const toScreen = (x, z) => [cx + x * scale, cy + z * scale];

  // Room floor
  ctx.beginPath();
  ctx.arc(cx, cy, radius * scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(250, 247, 242, 0.035)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 247, 242, 0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Walkable area
  ctx.beginPath();
  ctx.arc(cx, cy, (viewer.maxWalk || 2.4) * scale, 0, Math.PI * 2);
  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.35)';
  ctx.stroke();
  ctx.setLineDash([]);

  // Centre mark
  ctx.beginPath();
  ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(250, 247, 242, 0.35)';
  ctx.fill();

  // Doorways
  ctx.font = '600 9.5px "Plus Jakarta Sans", sans-serif';
  ctx.textBaseline = 'middle';
  for (const door of doors) {
    const [x, y] = toScreen(door.x, door.z);
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(212, 175, 55, 0.22)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#D4AF37';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#D4AF37';
    ctx.fill();

    const leftSide = x < cx;
    ctx.textAlign = leftSide ? 'right' : 'left';
    const tx = Math.min(cssW - 4, Math.max(4, x + (leftSide ? -11 : 11)));
    ctx.fillStyle = 'rgba(250, 247, 242, 0.85)';
    ctx.fillText(door.label, tx, y);
    doorHitAreas.push({ x, y, target: door.target });
  }

  // Viewer: position + view cone
  const [vx, vy] = toScreen(viewer.x || 0, viewer.z || 0);
  const yaw = ((viewer.yawDeg || 0) * Math.PI) / 180;
  const dirX = -Math.sin(yaw);
  const dirY = -Math.cos(yaw);
  const ang = Math.atan2(dirY, dirX);
  const cone = 0.55;
  const coneLen = 46;
  const grad = ctx.createRadialGradient(vx, vy, 4, vx, vy, coneLen);
  grad.addColorStop(0, 'rgba(250, 247, 242, 0.42)');
  grad.addColorStop(1, 'rgba(250, 247, 242, 0)');
  ctx.beginPath();
  ctx.moveTo(vx, vy);
  ctx.arc(vx, vy, coneLen, ang - cone, ang + cone);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(vx, vy, 6.5, 0, Math.PI * 2);
  ctx.fillStyle = '#FAF7F2';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#0B0B0C';
  ctx.stroke();
}

mapCanvas.addEventListener('click', (e) => {
  const rect = mapCanvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  let best = null;
  for (const hit of doorHitAreas) {
    const d = Math.hypot(hit.x - x, hit.y - y);
    if (d < 26 && (!best || d < best.d)) best = { ...hit, d };
  }
  if (best) send({ type: 'goto', zone: best.target });
});

/* ---------------------------------------------------------------- pairing */

async function connect(code) {
  pairError.textContent = '';
  pairBtn.disabled = true;
  pairBtn.textContent = 'Connecting…';
  try {
    link = await joinChannel({
      code,
      role: 'remote',
      onMessage: (event, payload) => {
        if (event !== 'state' || !payload) return;
        viewer = payload;
        lastStateAt = performance.now();
        renderViewer();
        updateLinkStatus();
      },
      onPeers: (roles) => {
        const online = roles.includes('headset');
        if (online && !headsetOnline) link?.send('cmd', { type: 'hello' });
        headsetOnline = online;
        updateLinkStatus();
      },
      onStatus: (status) => {
        if (status === 'offline') setStatus('Connection lost · reconnecting…', 'warn');
      },
    });
  } catch {
    pairError.textContent = 'Could not connect. Check the internet connection and try again.';
    pairBtn.disabled = false;
    pairBtn.textContent = 'Connect';
    return;
  }

  localStorage.setItem(CODE_KEY, code);
  const url = new URL(window.location.href);
  url.searchParams.set('code', code);
  history.replaceState(null, '', url);

  pairView.hidden = true;
  controlView.hidden = false;
  disconnectBtn.hidden = false;
  pairBtn.disabled = false;
  pairBtn.textContent = 'Connect';
  link.send('cmd', { type: 'hello' });
  renderViewer();
  updateLinkStatus();
}

function disconnect() {
  link?.close();
  link = null;
  viewer = null;
  headsetOnline = false;
  controlView.hidden = true;
  pairView.hidden = false;
  disconnectBtn.hidden = true;
  const url = new URL(window.location.href);
  url.searchParams.delete('code');
  history.replaceState(null, '', url);
  codeInput.focus();
}

pairForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = codeInput.value.trim();
  if (!isValidCode(code)) {
    pairError.textContent = 'Enter the 4-digit code shown on the headset.';
    return;
  }
  connect(code);
});

codeInput.addEventListener('input', () => {
  codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 4);
  pairError.textContent = '';
  if (codeInput.value.length === 4) pairForm.requestSubmit();
});

disconnectBtn.addEventListener('click', disconnect);

/* ---------------------------------------------------------------- controls */

controlView.querySelectorAll('.pad-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const cmd = btn.dataset.cmd;
    if (cmd === 'step') send({ type: 'step', dir: Number(btn.dataset.dir) });
    else if (cmd === 'turn') send({ type: 'turn', deg: Number(btn.dataset.deg) });
    else if (cmd === 'recenter') send({ type: 'recenter' });
  });
});

sayForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = sayInput.value.trim();
  if (!text) return;
  send({ type: 'say', text });
  sayInput.value = '';
});

window.addEventListener('resize', drawMap);
setInterval(updateLinkStatus, 2000);

/* ---------------------------------------------------------------- start */

buildRoomGrid();
buildSayChips();

if (!isRemoteConfigured()) {
  pairView.hidden = true;
  $('config-error').hidden = false;
} else {
  const fromUrl = new URLSearchParams(window.location.search).get('code');
  const code = isValidCode(fromUrl) ? fromUrl : null;
  if (code) {
    codeInput.value = code;
    connect(code);
  } else {
    codeInput.value = '';
    const last = localStorage.getItem(CODE_KEY);
    if (isValidCode(last)) codeInput.placeholder = last;
    codeInput.focus();
  }
}
