/**
 * Realtime link between a headset (the tour page) and one or more phone remotes.
 *
 * Both sides join a Supabase Realtime *broadcast* channel named after a 4-digit pairing code.
 * Broadcast messages go straight from one browser to the other through Supabase's realtime
 * servers: nothing is stored and no database table is touched. Presence tells each side
 * whether the other is connected.
 *
 * Messages
 *   remote  -> headset  event "cmd":   { type: 'goto', zone } | { type: 'step', dir }
 *                                      | { type: 'turn', deg } | { type: 'recenter' }
 *                                      | { type: 'say', text } | { type: 'hello' }
 *   headset -> remotes  event "state": { zone, yawDeg, x, z, roomRadius, inVR, transitioning }
 */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const CODE_LENGTH = 4;

export function isRemoteConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function randomCode() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 10 ** CODE_LENGTH;
  return String(n).padStart(CODE_LENGTH, '0');
}

export function isValidCode(code) {
  return new RegExp(`^\\d{${CODE_LENGTH}}$`).test(String(code || ''));
}

let clientPromise = null;
function getClient() {
  if (!clientPromise) {
    // Loaded on demand so the tour itself stays light for visitors who never pair a remote
    clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        realtime: { params: { eventsPerSecond: 30 } },
      })
    );
  }
  return clientPromise;
}

function rolesFromPresence(channel) {
  const roles = [];
  const presence = channel.presenceState();
  for (const key of Object.keys(presence)) {
    for (const meta of presence[key]) roles.push(meta.role);
  }
  return roles;
}

/**
 * Joins the pairing channel for `code`.
 *
 * @param {object} opts
 * @param {string} opts.code        4-digit pairing code
 * @param {'headset'|'remote'} opts.role
 * @param {(event: string, payload: object) => void} opts.onMessage
 * @param {(roles: string[]) => void} [opts.onPeers]   everyone else on the channel
 * @param {(status: string) => void} [opts.onStatus]   'connecting' | 'connected' | 'offline'
 * @param {boolean} [opts.requireFree]  headset only: fail with 'code-taken' if another
 *                                       headset already holds this code
 */
export async function joinChannel({ code, role, onMessage, onPeers, onStatus, requireFree = false }) {
  if (!isRemoteConfigured()) throw new Error('not-configured');
  const client = await getClient();
  const selfKey = `${role}-${randomCode()}${randomCode()}`;
  const channel = client.channel(`vyomi-remote-${code}`, {
    config: { broadcast: { self: false }, presence: { key: selfKey } },
  });

  let closed = false;
  const reportPeers = () => {
    if (!onPeers) return;
    const presence = channel.presenceState();
    const others = [];
    for (const key of Object.keys(presence)) {
      if (key === selfKey) continue;
      for (const meta of presence[key]) others.push(meta.role);
    }
    onPeers(others);
  };

  channel
    .on('broadcast', { event: 'cmd' }, ({ payload }) => onMessage?.('cmd', payload))
    .on('broadcast', { event: 'state' }, ({ payload }) => onMessage?.('state', payload))
    .on('presence', { event: 'sync' }, reportPeers);

  onStatus?.('connecting');

  await new Promise((resolve, reject) => {
    let firstSync = true;
    let tracked = false;
    const track = async () => {
      if (tracked) return;
      tracked = true;
      await channel.track({ role, at: Date.now() });
      resolve();
    };
    if (requireFree) {
      channel.on('presence', { event: 'sync' }, () => {
        if (!firstSync) return;
        firstSync = false;
        if (rolesFromPresence(channel).includes('headset')) {
          closed = true;
          client.removeChannel(channel);
          reject(new Error('code-taken'));
          return;
        }
        track();
      });
    }
    channel.subscribe((status) => {
      if (closed) return;
      if (status === 'SUBSCRIBED') {
        onStatus?.('connected');
        // Presence sync arrives right after joining; if the channel is empty it may not, so
        // fall back to tracking after a short grace period.
        if (requireFree) setTimeout(() => { firstSync = false; track(); }, 900);
        else track();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onStatus?.('offline');
        if (!tracked) reject(new Error(status));
      } else if (status === 'CLOSED') {
        onStatus?.('offline');
      }
    });
  });

  return {
    code,
    send(event, payload) {
      if (closed) return;
      channel.send({ type: 'broadcast', event, payload });
    },
    close() {
      if (closed) return;
      closed = true;
      channel.untrack().catch(() => {});
      client.removeChannel(channel);
    },
  };
}
