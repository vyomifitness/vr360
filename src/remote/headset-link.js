import QRCode from 'qrcode';
import { joinChannel, isRemoteConfigured, randomCode } from './channel.js';

/**
 * Tour (headset) side of the phone remote:
 *  - shows a pairing card with a 4-digit code and a QR code for the remote phone
 *  - streams where the viewer is and which way they face, so the remote can show it on a map
 *  - carries out the remote's commands (go to a room, step, turn, recentre, show a message)
 */

const STATE_MIN_INTERVAL_MS = 120;
const STATE_HEARTBEAT_MS = 2000;
const MAX_SAY_LENGTH = 90;
const SESSION_KEY = 'vyomi-remote-code';

export function setupHeadsetLink({
  getState,
  actions,
  notify,
  onRemoteConnectedChange,
  elements,
}) {
  const { openBtn, panel, closeBtn, codeEl, qrEl, urlEl, statusEl } = elements;
  let link = null;
  let joining = null;
  let remotesConnected = 0;
  let lastSent = null;
  let lastSentAt = 0;

  const remoteUrl = (code) => `${window.location.origin}/remote?code=${code}`;

  const setStatus = (text, tone = 'idle') => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.tone = tone;
  };

  const renderPairing = async (code) => {
    codeEl.textContent = code.split('').join(' ');
    const url = remoteUrl(code);
    urlEl.textContent = url.replace(/^https?:\/\//, '');
    try {
      qrEl.innerHTML = await QRCode.toString(url, {
        type: 'svg',
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#0B0B0C', light: '#FAF7F2' },
      });
    } catch {
      qrEl.textContent = '';
    }
  };

  const sendState = (force = false) => {
    if (!link) return;
    const now = performance.now();
    const s = getState();
    const changed =
      !lastSent ||
      s.zone !== lastSent.zone ||
      s.inVR !== lastSent.inVR ||
      s.transitioning !== lastSent.transitioning ||
      Math.abs(((s.yawDeg - lastSent.yawDeg + 540) % 360) - 180) > 2 ||
      Math.abs((s.pitchDeg ?? 0) - (lastSent.pitchDeg ?? 0)) > 2 ||
      Math.abs((s.hfovDeg ?? 0) - (lastSent.hfovDeg ?? 0)) > 3 ||
      Math.hypot(s.x - lastSent.x, s.z - lastSent.z) > 0.04;
    if (!force && !changed && now - lastSentAt < STATE_HEARTBEAT_MS) return;
    if (!force && now - lastSentAt < STATE_MIN_INTERVAL_MS) return;
    lastSent = s;
    lastSentAt = now;
    link.send('state', s);
  };

  const handleCommand = (cmd) => {
    if (!cmd || typeof cmd.type !== 'string') return;
    switch (cmd.type) {
      case 'hello':
        sendState(true);
        break;
      case 'goto':
        if (typeof cmd.zone === 'string') actions.goto(cmd.zone);
        break;
      case 'step':
        actions.step(cmd.dir === -1 ? -1 : 1);
        break;
      case 'turn': {
        const deg = Number(cmd.deg);
        if (Number.isFinite(deg)) actions.turn(Math.max(-180, Math.min(180, deg)));
        break;
      }
      case 'recenter':
        actions.recenter();
        break;
      case 'say': {
        const text = String(cmd.text || '').trim().slice(0, MAX_SAY_LENGTH);
        if (text) actions.say(text);
        break;
      }
      default:
        break;
    }
  };

  const onPeers = (roles) => {
    const count = roles.filter((r) => r === 'remote').length;
    if (count === remotesConnected) return;
    const wasConnected = remotesConnected > 0;
    remotesConnected = count;
    const connected = count > 0;
    setStatus(
      connected ? `Remote connected${count > 1 ? ` (${count})` : ''}` : 'Waiting for the remote phone…',
      connected ? 'ok' : 'idle'
    );
    openBtn?.classList.toggle('is-linked', connected);
    if (connected !== wasConnected) {
      onRemoteConnectedChange?.(connected);
      notify(connected ? 'Phone remote connected' : 'Phone remote disconnected');
      if (connected) sendState(true);
    }
  };

  const connect = async () => {
    if (link) return link;
    if (joining) return joining;
    joining = (async () => {
      let code = sessionStorage.getItem(SESSION_KEY) || randomCode();
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await renderPairing(code);
        setStatus('Connecting…', 'idle');
        try {
          link = await joinChannel({
            code,
            role: 'headset',
            requireFree: true,
            onMessage: (event, payload) => {
              if (event === 'cmd') handleCommand(payload);
            },
            onPeers,
            onStatus: (status) => {
              if (status === 'offline') setStatus('Connection lost · reconnecting…', 'warn');
              else if (status === 'connected' && remotesConnected === 0) {
                setStatus('Waiting for the remote phone…', 'idle');
              }
            },
          });
          sessionStorage.setItem(SESSION_KEY, code);
          setStatus('Waiting for the remote phone…', 'idle');
          return link;
        } catch (err) {
          if (err?.message === 'code-taken') {
            code = randomCode();
            continue;
          }
          setStatus('Could not connect · check the internet connection', 'warn');
          throw err;
        }
      }
      setStatus('Could not get a free code · try again', 'warn');
      throw new Error('no-free-code');
    })().finally(() => {
      joining = null;
    });
    return joining;
  };

  const open = () => {
    if (!isRemoteConfigured()) {
      notify('The phone remote is not set up on this site yet');
      return;
    }
    panel.hidden = false;
    openBtn?.setAttribute('aria-expanded', 'true');
    connect().catch(() => {});
  };

  const close = () => {
    panel.hidden = true;
    openBtn?.setAttribute('aria-expanded', 'false');
  };

  openBtn?.addEventListener('click', () => {
    openBtn.blur();
    if (panel.hidden) open();
    else close();
  });
  closeBtn?.addEventListener('click', close);
  panel.addEventListener('click', (e) => {
    if (e.target === panel) close();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) close();
  });

  // Reconnect silently after a reload if this tab was already paired
  if (isRemoteConfigured() && sessionStorage.getItem(SESSION_KEY)) {
    connect().catch(() => {});
  }

  return {
    /** Call every frame; sends at most ~8 updates a second and only when something changed. */
    tick() {
      if (link && remotesConnected > 0) sendState(false);
    },
    isLinked: () => remotesConnected > 0,
  };
}
