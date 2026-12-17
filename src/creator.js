// Read the Signals — creator auto-hold (Milestone 4).
//
// A creator connects their OWN YouTube channel via OAuth. When the
// deterministic cluster rubric flags a Strong promotion pattern on that
// channel, the cluster comments (plus related promotional comments shown
// in the evidence) are held for review through the official YouTube Data
// API: comments.setModerationStatus, moderationStatus=heldForReview,
// owner-authorized, youtube.force-ssl scope, 50 quota units per call, up
// to 50 comment IDs per call (verified against Google docs 2026-12-17).
//
// Hard invariants:
// * Own channel only — a channel-id mismatch is a hard refusal.
// * Auto-hold only. NEVER auto-reject, NEVER banAuthor automatically.
//   Publish/reject/ban are explicit creator decisions in the queue.
// * Likely tier is alert-only unless the creator opts in (default off).
// * Token/API/quota failure falls back to alert-only and tells the
//   creator (dashboard banner + audit log + email when configured).
//   No silent failure, no retry storms.
// * Refresh tokens are encrypted at rest (AES-GCM, env-held key).
//   Access tokens are never stored.
// * Pattern language only (v1/v2 language rules): holds are about a
//   comment pattern, never a verdict about a person.

const SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';
const MODERATION_UNITS = 50;
const DAY = 86400000;
const iso = t => new Date(t).toISOString();
const isCreatorPlan = user => !!user && ['creator', 'paid'].includes(user.plan);

// ---------------- token encryption (AES-GCM, env key) ----------------
// CREATOR_TOKEN_ENCRYPTION_KEY is a base64/base64url 32-byte key held as a
// platform secret (wrangler secret put), never in the repo or database.
// Generate: openssl rand -base64 32. token_key_version is stored per
// connection so a future rotation can re-encrypt or force reconnect.
// Losing the key means creators reconnect; a compromised key means rotate
// AND revoke Google tokens. The dev server sets a published dev-only key
// so local mock flow works — never use it in production.
function b64urlEncode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(text) {
  const b64 = String(text).replace(/-/g, '+').replace(/_/g, '/')
    .padEnd(Math.ceil(String(text).length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}
async function importKey(env) {
  const raw = env.CREATOR_TOKEN_ENCRYPTION_KEY;
  if (!raw) {
    const e = new Error('Creator token encryption key not configured (CREATOR_TOKEN_ENCRYPTION_KEY secret).');
    e.code = 'CREATOR_NOT_CONFIGURED';
    throw e;
  }
  const bytes = b64urlDecode(raw);
  if (bytes.length !== 32) {
    const e = new Error('CREATOR_TOKEN_ENCRYPTION_KEY must decode to 32 bytes (openssl rand -base64 32).');
    e.code = 'CREATOR_NOT_CONFIGURED';
    throw e;
  }
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function encryptToken(env, plaintext, aad) {
  const key = await importKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) },
    key, new TextEncoder().encode(plaintext));
  return { ciphertext: b64urlEncode(cipher), iv: b64urlEncode(iv), keyVersion: 1 };
}
async function decryptToken(env, { ciphertext, iv }, aad) {
  const key = await importKey(env);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: new TextEncoder().encode(aad) },
    key, b64urlDecode(ciphertext));
  return new TextDecoder().decode(plain);
}
const tokenAad = (userId, channelId) => `rts-creator-refresh:${userId}:${channelId}`;

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomToken() {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

// ---------------- OAuth + moderation clients ----------------
// One interface, two implementations (same pattern as youtube.js):
// mockClient() for dev/tests, realClient(env) code-complete behind config.
const MOCK_CHANNELS = {
  tom: { channelId: 'UCtomBilyeuMock', handle: '@TomBilyeu', title: 'Tom Bilyeu',
    uploadsPlaylistId: 'UUtomBilyeuMock', subscriberCount: 3200000, videoCount: 1400 },
  clean: { channelId: 'UCcryptoMock', handle: '@LedgerAndLogic', title: 'Ledger and Logic',
    uploadsPlaylistId: 'UUcryptoMock', subscriberCount: 210000, videoCount: 340 },
  gaming: { channelId: 'UCgamingMock', handle: '@BlockQuestFamily', title: 'BlockQuest Family',
    uploadsPlaylistId: 'UUgamingMock', subscriberCount: 480000, videoCount: 620 },
};
function mockCreatorClient() {
  const calls = [];
  const statuses = new Map();
  const byRefresh = {
    'mock-refresh-tom': 'tom', 'mock-refresh-clean': 'clean',
    'mock-refresh-gaming': 'gaming', 'mock-refresh-modfail': 'tom',
  };
  const byAccess = {
    'mock-access-tom': 'tom', 'mock-access-clean': 'clean',
    'mock-access-gaming': 'gaming', 'mock-access-revoked': 'tom',
    'mock-access-modfail': 'tom',
  };
  return {
    kind: 'mock', calls, statuses,
    authorizationUrl({ state }) {
      return `/creator/oauth/mock?state=${encodeURIComponent(state)}`;
    },
    async exchangeCode(code) {
      calls.push({ method: 'oauth.exchange', code });
      const key = String(code || '').replace(/^mock-/, '');
      if (key === 'revoked') return { accessToken: 'mock-access-revoked',
        refreshToken: 'mock-refresh-revoked', expiresIn: 3600, scope: SCOPE };
      if (key === 'modfail') return { accessToken: 'mock-access-modfail',
        refreshToken: 'mock-refresh-modfail', expiresIn: 3600, scope: SCOPE };
      if (!MOCK_CHANNELS[key]) {
        const e = new Error('Mock OAuth code not recognized.'); e.code = 'OAUTH_EXCHANGE_FAILED'; throw e;
      }
      return { accessToken: `mock-access-${key}`, refreshToken: `mock-refresh-${key}`,
        expiresIn: 3600, scope: SCOPE };
    },
    async refresh(refreshToken) {
      calls.push({ method: 'oauth.refresh' });
      if (refreshToken === 'mock-refresh-revoked') {
        const e = new Error('Google token was revoked or expired (invalid_grant).');
        e.code = 'TOKEN_REVOKED'; throw e;
      }
      const key = byRefresh[refreshToken];
      if (!key) { const e = new Error('Unknown mock refresh token.'); e.code = 'TOKEN_REVOKED'; throw e; }
      return { accessToken: refreshToken === 'mock-refresh-modfail'
        ? 'mock-access-modfail' : `mock-access-${key}`, expiresIn: 3600, scope: SCOPE };
    },
    async revoke(refreshToken) { calls.push({ method: 'oauth.revoke' }); return { ok: true }; },
    async channelsMine(accessToken) {
      calls.push({ method: 'channels.list.mine', units: 1 });
      const key = byAccess[accessToken];
      if (!key) { const e = new Error('Mock access token not recognized.'); e.code = 'OAUTH_UNAUTHORIZED'; throw e; }
      return { channel: { ...MOCK_CHANNELS[key] }, units: 1 };
    },
    async setModerationStatus(accessToken, commentIds, status, { banAuthor = false } = {}) {
      calls.push({ method: 'comments.setModerationStatus', commentIds: [...commentIds], status, banAuthor, units: MODERATION_UNITS });
      if (!['heldForReview', 'published', 'rejected'].includes(status))
        throw new Error(`bad moderation status ${status}`);
      if (banAuthor && status !== 'rejected') throw new Error('banAuthor only valid with rejected');
      if (accessToken === 'mock-access-modfail') {
        const e = new Error('YouTube API 403 forbidden (mock moderation failure).');
        e.code = 'YOUTUBE_API_ERROR'; e.units = MODERATION_UNITS; throw e;
      }
      for (const id of commentIds) statuses.set(id, status);
      return { units: MODERATION_UNITS };
    },
  };
}

function realCreatorClient(env = {}, fetchImpl = globalThis.fetch) {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    const e = new Error('Google OAuth client not configured (GOOGLE_OAUTH_CLIENT_ID/SECRET).');
    e.code = 'CREATOR_NOT_CONFIGURED';
    throw e;
  }
  async function tokenRequest(params) {
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(`Google OAuth ${res.status} ${body.error || ''}`.trim());
      e.code = body.error === 'invalid_grant' ? 'TOKEN_REVOKED' : 'OAUTH_EXCHANGE_FAILED';
      throw e;
    }
    return body;
  }
  return {
    kind: 'real',
    authorizationUrl({ state, redirectUri }) {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', SCOPE);
      url.searchParams.set('access_type', 'offline');
      url.searchParams.set('prompt', 'consent'); // ensure a refresh token is issued
      url.searchParams.set('include_granted_scopes', 'false');
      url.searchParams.set('state', state);
      return url.toString();
    },
    async exchangeCode(code, redirectUri) {
      const body = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' });
      return { accessToken: body.access_token, refreshToken: body.refresh_token || null,
        expiresIn: body.expires_in, scope: body.scope || '' };
    },
    async refresh(refreshToken) {
      const body = await tokenRequest({ refresh_token: refreshToken, grant_type: 'refresh_token' });
      return { accessToken: body.access_token, refreshToken: body.refresh_token || null,
        expiresIn: body.expires_in, scope: body.scope || '' };
    },
    async revoke(refreshToken) {
      const res = await fetchImpl('https://oauth2.googleapis.com/revoke', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken }),
      });
      return { ok: res.ok };
    },
    async channelsMine(accessToken) {
      const url = new URL('https://www.googleapis.com/youtube/v3/channels');
      url.searchParams.set('part', 'snippet,statistics,contentDetails');
      url.searchParams.set('mine', 'true');
      const res = await fetchImpl(url.toString(), { headers: { authorization: `Bearer ${accessToken}` } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const e = new Error(`YouTube API ${res.status} ${body?.error?.errors?.[0]?.reason || ''}`.trim());
        e.code = res.status === 401 ? 'TOKEN_REVOKED' : 'YOUTUBE_API_ERROR'; e.units = 1; throw e;
      }
      const item = body.items?.[0];
      if (!item) return { channel: null, units: 1 };
      return { units: 1, channel: {
        channelId: item.id, handle: item.snippet?.customUrl || null,
        title: item.snippet?.title || null, createdAt: item.snippet?.publishedAt || null,
        uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads || null,
        subscriberCount: item.statistics?.hiddenSubscriberCount ? null
          : Number(item.statistics?.subscriberCount ?? NaN),
        videoCount: Number(item.statistics?.videoCount ?? NaN),
      } };
    },
    async setModerationStatus(accessToken, commentIds, status, { banAuthor = false } = {}) {
      const url = new URL('https://www.googleapis.com/youtube/v3/comments/setModerationStatus');
      url.searchParams.set('id', commentIds.slice(0, 50).join(','));
      url.searchParams.set('moderationStatus', status);
      if (banAuthor) url.searchParams.set('banAuthor', 'true');
      const res = await fetchImpl(url.toString(), {
        method: 'POST', headers: { authorization: `Bearer ${accessToken}` } });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const reason = body?.error?.errors?.[0]?.reason || '';
        const e = new Error(`YouTube API ${res.status} ${reason}`.trim());
        e.code = reason === 'quotaExceeded' || reason === 'dailyLimitExceeded' ? 'QUOTA_EXCEEDED'
          : res.status === 401 ? 'TOKEN_REVOKED' : 'YOUTUBE_API_ERROR';
        e.units = MODERATION_UNITS; // every request costs, including invalid ones
        throw e;
      }
      return { units: MODERATION_UNITS };
    },
  };
}

function unconfiguredClient() {
  const fail = () => {
    const e = new Error('Creator connect is not configured yet (Google OAuth client). See README config section.');
    e.code = 'CREATOR_NOT_CONFIGURED';
    throw e;
  };
  return { kind: 'unconfigured', authorizationUrl: fail, exchangeCode: fail,
    refresh: fail, revoke: fail, channelsMine: fail, setModerationStatus: fail };
}
function creatorClientFromEnv(env = {}, fetchImpl = globalThis.fetch) {
  if (env.CREATOR_OAUTH_PROVIDER === 'mock') return mockCreatorClient();
  if (env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET)
    return realCreatorClient(env, fetchImpl);
  return unconfiguredClient();
}

// ---------------- blocked-words generator ----------------
// YouTube has NO API for blocked words. This generates a copy-paste block
// for YouTube Studio's Community settings; once pasted, YouTube itself
// holds matching comments. Variants cover spacing/dots/leetspeak-lite and
// domain forms. The creator reviews before pasting — broad words hold
// ordinary comments too, and the UI says so.
const LURE_PHRASES = {
  'free-currency-lure': ['free robux', 'robux generator', 'free v-bucks', 'v-bucks generator',
    'free vbucks', 'free minecoins', 'minecoins generator', 'robux hack', 'vbucks hack'],
  'off-platform-migration': ['dm me', 'message me on discord', 'discord.gg', 't.me', 'join my telegram'],
  'fake-giveaway-mechanic': ['winner dm me', 'check your dms winner', 'comment to enter winner'],
  'account-selling': ['selling og account', 'buying og account', 'og account for sale'],
  'profile-link-lure': ['link in my profile', 'link in my bio', 'check my channel'],
};
const LEET = { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7' };
function entityVariants(raw) {
  const base = String(raw || '').trim().toLowerCase().replace(/^\$/, '');
  if (!base) return [];
  if (LURE_PHRASES[base]) return [...LURE_PHRASES[base]];
  const out = new Set([base]);
  const compact = base.replace(/[^a-z0-9]/g, '');
  if (compact && compact !== base) out.add(compact);
  if (/^[a-z0-9]+$/.test(compact) && compact.length >= 4) {
    out.add(compact.split('').join(' '));            // v e x o r u m
    out.add(compact.split('').join('.'));            // v.e.x.o.r.u.m
    out.add(compact.replace(/[aeiost]/g, c => LEET[c])); // leetspeak-lite
    out.add(`${compact}.com`); out.add(`${compact}.io`);
    out.add(`www.${compact}.com`);
  }
  if (base.includes('.')) { // already a domain form
    const stem = base.split('.')[0];
    if (stem.length >= 4) { out.add(stem); out.add(`${stem}.com`); out.add(`${stem}.io`); }
  }
  return [...out];
}
function generateBlockedWords(entities) {
  const words = [];
  const seen = new Set();
  const labels = [];
  for (const e of entities || []) {
    const key = typeof e === 'string' ? e : (e.entityKey || e.key || e.entityLabel || e.label);
    const label = typeof e === 'string' ? e : (e.entityLabel || e.label || key);
    if (!key) continue;
    if (!labels.includes(label)) labels.push(label);
    for (const variant of [...entityVariants(key), ...entityVariants(label)]) {
      const v = variant.trim().toLowerCase();
      if (!v || seen.has(v) || words.length >= 120) continue;
      seen.add(v); words.push(v);
    }
  }
  return { words, text: words.join('\n'), entities: labels };
}

// ---------------- creator service ----------------
function createCreatorService({ db, env = {}, client, quota, ensureMonitored = null,
  fetchImpl = globalThis.fetch }) {
  const redirectUri = origin =>
    `${(env.APP_BASE_URL || origin || 'http://localhost:8787').replace(/\/$/, '')}/creator/oauth/callback`;

  async function audit({ userId, connectionId = null, channelId = null, videoId = null,
    commentId = null, clusterId = null, action, actor, detail = null, now }) {
    await db.insert('moderation_audit', {
      id: crypto.randomUUID(), user_id: userId, connection_id: connectionId,
      channel_id: channelId, video_id: videoId, comment_id: commentId,
      cluster_id: clusterId, action, actor, detail_json: detail, created_at: iso(now),
    });
  }

  async function notify(user, subject, text) {
    // Dashboard banner + audit log are the always-on notice; email is sent
    // too when Resend is configured. Never throws into the hold path.
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !user?.email) return { emailed: false };
    try {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: user.email, subject, text }),
      });
      return { emailed: res.ok };
    } catch { return { emailed: false }; }
  }

  async function getConnection(userId) {
    const rows = await db.find('creator_connections', { user_id: userId });
    return rows.sort((a, b) => String(b.updated_at || b.created_at)
      .localeCompare(String(a.updated_at || a.created_at)))[0] || null;
  }

  async function beginConnect(user, { origin = null, now = new Date() } = {}) {
    if (!isCreatorPlan(user)) return { ok: false, status: 403, code: 'CREATOR_PLAN_REQUIRED',
      message: 'Creator auto-hold is part of the Creator plan. Parents and viewers stay free.' };
    if (client.kind === 'unconfigured') return { ok: false, status: 503, code: 'CREATOR_NOT_CONFIGURED',
      message: 'Creator connect is not configured yet (Google OAuth client). See README config section.' };
    await importKey(env); // fail before OAuth if we cannot store the token safely
    const state = randomToken();
    await db.insert('oauth_states', {
      state_hash: await sha256Hex(state), user_id: user.id,
      created_at: iso(now), expires_at: iso(now.getTime() + 15 * 60000), used_at: null,
    });
    return { ok: true, url: client.authorizationUrl({ state, redirectUri: redirectUri(origin) }) };
  }

  async function completeConnect(user, { code, state, origin = null, now = new Date() } = {}) {
    if (!isCreatorPlan(user)) return { ok: false, status: 403, code: 'CREATOR_PLAN_REQUIRED',
      message: 'Creator auto-hold is part of the Creator plan.' };
    if (!code || !state) return { ok: false, status: 400, code: 'OAUTH_CALLBACK_INVALID',
      message: 'That connect link was incomplete. Start again from the Creator page.' };
    const row = await db.get('oauth_states', await sha256Hex(String(state)));
    if (!row || row.user_id !== user.id || row.used_at || new Date(row.expires_at) <= now)
      return { ok: false, status: 400, code: 'OAUTH_STATE_INVALID',
        message: 'That connect link expired or was already used. Start again from the Creator page.' };
    await db.update('oauth_states', row.state_hash, { used_at: iso(now) });

    let tokens, channel;
    try {
      tokens = await client.exchangeCode(code, redirectUri(origin));
      if (!tokens.refreshToken) return { ok: false, status: 400, code: 'OAUTH_NO_REFRESH_TOKEN',
        message: 'Google did not issue a refresh token. Remove Read the Signals from your Google account permissions, then connect again.' };
      if (tokens.scope && !tokens.scope.split(/\s+/).includes(SCOPE))
        return { ok: false, status: 400, code: 'OAUTH_SCOPE_MISSING',
          message: 'The YouTube moderation permission was not granted, so auto-hold cannot work. Connect again and approve it.' };
      const mine = await client.channelsMine(tokens.accessToken);
      if (mine.units && quota) await quota.record(now, mine.units);
      channel = mine.channel;
      if (!channel?.channelId) return { ok: false, status: 400, code: 'OAUTH_NO_CHANNEL',
        message: 'That Google account has no YouTube channel to connect.' };
    } catch (e) {
      if (e.units && quota) await quota.record(now, e.units).catch(() => null);
      return { ok: false, status: e.code === 'CREATOR_NOT_CONFIGURED' ? 503 : 502,
        code: e.code || 'OAUTH_FAILED',
        message: 'Could not finish connecting your channel. Nothing was stored; try again.' };
    }

    const encrypted = await encryptToken(env, tokens.refreshToken, tokenAad(user.id, channel.channelId));
    const existing = await getConnection(user.id);
    // One connected channel per account (MVP). Replacing a channel revokes
    // the old token first; same-channel reconnect keeps creator settings.
    if (existing && existing.channel_id !== channel.channelId && existing.refresh_token_ciphertext) {
      try {
        const old = await decryptToken(env,
          { ciphertext: existing.refresh_token_ciphertext, iv: existing.refresh_token_iv },
          tokenAad(user.id, existing.channel_id));
        await client.revoke(old);
      } catch { /* local deletion below still proceeds */ }
      await audit({ userId: user.id, connectionId: existing.id, channelId: existing.channel_id,
        action: 'disconnected', actor: 'creator', detail: { reason: 'replaced by another channel' }, now });
    }
    const sameChannel = existing && existing.channel_id === channel.channelId;
    const connection = {
      id: sameChannel ? existing.id : crypto.randomUUID(),
      user_id: user.id, channel_id: channel.channelId,
      channel_title: channel.title || null, channel_handle: channel.handle || null,
      status: 'connected', auto_hold_enabled: 1,
      hold_likely: sameChannel ? existing.hold_likely : 0,
      refresh_token_ciphertext: encrypted.ciphertext, refresh_token_iv: encrypted.iv,
      token_key_version: encrypted.keyVersion, scope: SCOPE,
      last_error: null, last_error_at: null,
      connected_at: iso(now), disconnected_at: null,
      created_at: sameChannel ? existing.created_at : iso(now), updated_at: iso(now),
    };
    if (existing && !sameChannel) await db.remove('creator_connections', existing.id);
    await db.upsert('creator_connections', connection);
    await audit({ userId: user.id, connectionId: connection.id, channelId: channel.channelId,
      action: 'connected', actor: 'creator',
      detail: { channelTitle: channel.title || null, channelHandle: channel.handle || null }, now });

    // Monitor the creator's own channel through the same shared polling.
    // This can immediately score an active video and auto-hold a Strong
    // cluster — that is the point of connecting.
    let monitorError = null;
    if (ensureMonitored) {
      try { await ensureMonitored(user, channel, now); }
      catch (e) { monitorError = e.code || 'monitor setup failed'; }
    }
    return { ok: true, connection: await getConnection(user.id), channel, monitorError };
  }

  async function disconnect(user, now = new Date()) {
    const connection = await getConnection(user.id);
    if (!connection || connection.status === 'disconnected')
      return { ok: false, status: 404, code: 'NOT_CONNECTED', message: 'No channel is connected.' };
    let revokeOk = true;
    if (connection.refresh_token_ciphertext) {
      try {
        const refresh = await decryptToken(env,
          { ciphertext: connection.refresh_token_ciphertext, iv: connection.refresh_token_iv },
          tokenAad(user.id, connection.channel_id));
        const r = await client.revoke(refresh);
        revokeOk = r.ok !== false;
      } catch { revokeOk = false; }
    }
    await db.update('creator_connections', connection.id, {
      status: 'disconnected', auto_hold_enabled: 0,
      refresh_token_ciphertext: null, refresh_token_iv: null,
      disconnected_at: iso(now), updated_at: iso(now),
      last_error: revokeOk ? null
        : 'Local token deleted, but Google revoke did not confirm. Remove Read the Signals in your Google account permissions to be certain.',
      last_error_at: revokeOk ? null : iso(now),
    });
    await audit({ userId: user.id, connectionId: connection.id, channelId: connection.channel_id,
      action: 'disconnected', actor: 'creator', detail: { revokeConfirmed: revokeOk }, now });
    return { ok: true, revokeOk };
  }

  async function updateSettings(user, { paused = null, holdLikely = null } = {}, now = new Date()) {
    const connection = await getConnection(user.id);
    if (!connection || connection.status === 'disconnected')
      return { ok: false, status: 404, code: 'NOT_CONNECTED', message: 'Connect your channel first.' };
    const patch = { updated_at: iso(now) };
    if (paused != null) {
      patch.auto_hold_enabled = paused ? 0 : 1;
      patch.status = paused ? 'paused' : (connection.status === 'error' ? 'error' : 'connected');
      if (!paused && connection.status === 'error') {
        return { ok: false, status: 409, code: 'RECONNECT_REQUIRED',
          message: 'Auto-hold paused after a token problem. Reconnect your channel to resume.' };
      }
    }
    if (holdLikely != null) patch.hold_likely = holdLikely ? 1 : 0;
    await db.update('creator_connections', connection.id, patch);
    if (paused != null) await audit({ userId: user.id, connectionId: connection.id,
      channelId: connection.channel_id, action: paused ? 'paused' : 'resumed',
      actor: 'creator', now });
    if (holdLikely != null) await audit({ userId: user.id, connectionId: connection.id,
      channelId: connection.channel_id, action: 'settings', actor: 'creator',
      detail: { holdLikely: !!holdLikely }, now });
    return { ok: true, connection: await getConnection(user.id) };
  }

  async function accessTokenFor(connection) {
    if (!connection.refresh_token_ciphertext) {
      const e = new Error('No stored Google token. Reconnect your channel.');
      e.code = 'TOKEN_REVOKED'; throw e;
    }
    const refresh = await decryptToken(env,
      { ciphertext: connection.refresh_token_ciphertext, iv: connection.refresh_token_iv },
      tokenAad(connection.user_id, connection.channel_id));
    const tokens = await client.refresh(refresh);
    if (tokens.refreshToken && tokens.refreshToken !== refresh) {
      const encrypted = await encryptToken(env, tokens.refreshToken,
        tokenAad(connection.user_id, connection.channel_id));
      await db.update('creator_connections', connection.id, {
        refresh_token_ciphertext: encrypted.ciphertext,
        refresh_token_iv: encrypted.iv, token_key_version: encrypted.keyVersion,
      });
    }
    return tokens.accessToken;
  }

  async function pauseForTokenFailure(connection, user, error, clusterId, videoId, now) {
    const message = 'Auto-hold paused: Google token problem (' + (error.code || 'refresh failed') +
      '). Comments are alert-only until you reconnect your channel.';
    await db.update('creator_connections', connection.id, {
      status: 'error', auto_hold_enabled: 0, last_error: message,
      last_error_at: iso(now), updated_at: iso(now) });
    await audit({ userId: user.id, connectionId: connection.id, channelId: connection.channel_id,
      videoId, clusterId, action: 'auto_hold_paused', actor: 'system',
      detail: { code: error.code || 'TOKEN_REFRESH_FAILED' }, now });
    await notify(user, 'Read the Signals: creator auto-hold paused',
      `${message}\n\nReconnect from your Creator page to resume. Nothing was rejected or banned.`);
    return message;
  }

  function clusterComments(candidate) {
    const byId = new Map();
    for (const c of candidate.comments || []) byId.set(c.id, { ...c, inCluster: true });
    for (const c of candidate.related || [])
      if (!byId.has(c.id)) byId.set(c.id, { ...c, inCluster: false });
    return [...byId.values()];
  }

  async function recordHeldRows(connection, videoRow, candidate, report, comments, status, error, now) {
    const clusterId = `${videoRow.video_id}:${report.entityKey}`;
    for (const c of comments) {
      const existing = (await db.find('held_comments',
        { user_id: connection.user_id, comment_id: c.id }))[0];
      const row = {
        id: existing?.id || crypto.randomUUID(),
        user_id: connection.user_id, connection_id: connection.id,
        channel_id: videoRow.channel_id, video_id: videoRow.video_id,
        comment_id: c.id, cluster_id: clusterId, entity_key: report.entityKey,
        tier: candidate.result.tier, status,
        evidence_json: { comment: { commentId: c.id, handle: c.authorHandle,
            text: String(c.text || '').slice(0, 280), likeCount: c.likeCount ?? 0,
            publishedAt: c.publishedAt, inCluster: c.inCluster,
            deepLink: `https://www.youtube.com/watch?v=${videoRow.video_id}&lc=${c.id}` },
          report },
        held_at: status === 'held' ? iso(now) : (existing?.held_at || null),
        decided_at: existing?.decided_at || null,
        last_attempt_at: iso(now), last_error: error || null,
        created_at: existing?.created_at || iso(now), updated_at: iso(now),
        purge_after: iso(now.getTime() + 30 * DAY),
      };
      await db.upsert('held_comments', row);
    }
    return clusterId;
  }

  // Process one scored candidate for one connection. Exported separately
  // from handleCluster so the wrong-channel hard refusal is testable.
  async function processForConnection(connection, { videoRow, candidate, report, now = new Date() }) {
    const clusterId = `${videoRow.video_id}:${report.entityKey}`;
    const tier = candidate.result.tier;
    if (connection.channel_id !== videoRow.channel_id) {
      await audit({ userId: connection.user_id, connectionId: connection.id,
        channelId: videoRow.channel_id, videoId: videoRow.video_id, clusterId,
        action: 'hold_refused', actor: 'system',
        detail: { reason: 'channel mismatch — auto-hold only acts on the connected channel' }, now });
      return { ok: false, held: 0, code: 'WRONG_CHANNEL' };
    }
    const user = await db.get('users', connection.user_id);
    if (!user || !isCreatorPlan(user))
      return { ok: false, held: 0, code: 'CREATOR_PLAN_REQUIRED' };
    const shouldHold = tier === 'strong' || (tier === 'likely' && connection.hold_likely);
    if (!shouldHold) return { ok: true, held: 0, code: 'ALERT_ONLY' };
    if (connection.status !== 'connected' || !connection.auto_hold_enabled)
      return { ok: false, held: 0, code: 'AUTO_HOLD_PAUSED' };

    const comments = clusterComments(candidate);
    const pending = [];
    for (const c of comments) {
      const existing = (await db.find('held_comments',
        { user_id: user.id, comment_id: c.id }))[0];
      if (!existing) { pending.push(c); continue; }
      if (['held', 'published', 'rejected'].includes(existing.status)) continue; // idempotent
      // Failed rows retry at most hourly — no retry storms on rescore.
      if (existing.status === 'failed' &&
          now - new Date(existing.last_attempt_at || 0) >= 3600000) pending.push(c);
    }
    if (!pending.length) return { ok: true, held: 0, code: 'ALREADY_HELD' };

    if (quota && (await quota.state(now)).exhausted) {
      const message = 'Daily YouTube quota budget exhausted; auto-hold fell back to alert-only for this cluster.';
      await recordHeldRows(connection, videoRow, candidate, report, pending, 'failed', message, now);
      await db.update('creator_connections', connection.id,
        { last_error: message, last_error_at: iso(now), updated_at: iso(now) });
      await audit({ userId: user.id, connectionId: connection.id, channelId: connection.channel_id,
        videoId: videoRow.video_id, clusterId, action: 'hold_failed', actor: 'system',
        detail: { code: 'QUOTA_EXHAUSTED_LOCAL', comments: pending.length }, now });
      await notify(user, 'Read the Signals: auto-hold fell back to alert-only', message);
      return { ok: false, held: 0, code: 'QUOTA_EXHAUSTED_LOCAL' };
    }

    let accessToken;
    try {
      accessToken = await accessTokenFor(connection);
    } catch (e) {
      await recordHeldRows(connection, videoRow, candidate, report, pending, 'failed',
        'Google token problem; alert-only until reconnect.', now);
      await pauseForTokenFailure(connection, user, e, clusterId, videoRow.video_id, now);
      return { ok: false, held: 0, code: e.code || 'TOKEN_REFRESH_FAILED' };
    }

    let held = 0;
    for (let i = 0; i < pending.length; i += 50) {
      const batch = pending.slice(i, i + 50);
      try {
        const result = await client.setModerationStatus(
          accessToken, batch.map(c => c.id), 'heldForReview', { banAuthor: false });
        if (quota) await quota.record(now, result.units || MODERATION_UNITS);
        await recordHeldRows(connection, videoRow, candidate, report, batch, 'held', null, now);
        for (const c of batch) await audit({ userId: user.id, connectionId: connection.id,
          channelId: connection.channel_id, videoId: videoRow.video_id, commentId: c.id,
          clusterId, action: 'held', actor: 'system',
          detail: { tier, entityKey: report.entityKey, inCluster: c.inCluster }, now });
        held += batch.length;
      } catch (e) {
        if (quota) await quota.record(now, e.units || MODERATION_UNITS).catch(() => null);
        const message = 'YouTube moderation call failed (' + (e.code || 'API error') +
          '); comments were left public and this cluster is alert-only. Nothing was rejected.';
        await recordHeldRows(connection, videoRow, candidate, report, batch, 'failed', message, now);
        await db.update('creator_connections', connection.id,
          { last_error: message, last_error_at: iso(now), updated_at: iso(now) });
        await audit({ userId: user.id, connectionId: connection.id, channelId: connection.channel_id,
          videoId: videoRow.video_id, clusterId, action: 'hold_failed', actor: 'system',
          detail: { code: e.code || 'YOUTUBE_API_ERROR', comments: batch.length }, now });
        await notify(user, 'Read the Signals: auto-hold fell back to alert-only', message);
        if (e.code === 'TOKEN_REVOKED')
          await pauseForTokenFailure(connection, user, e, clusterId, videoRow.video_id, now);
        return { ok: false, held, code: e.code || 'YOUTUBE_API_ERROR' };
      }
    }
    if (held) await db.update('creator_connections', connection.id,
      { last_error: null, last_error_at: null, updated_at: iso(now) });
    return { ok: true, held, code: 'HELD' };
  }

  async function handleCluster({ videoRow, candidate, report, now = new Date() }) {
    if (!candidate?.result?.tier) return [];
    const connections = (await db.find('creator_connections', { channel_id: videoRow.channel_id }))
      .filter(c => c.status !== 'disconnected');
    const results = [];
    for (const connection of connections)
      results.push(await processForConnection(connection, { videoRow, candidate, report, now }));
    return results;
  }

  async function decide(user, { commentId = null, clusterId = null, decision,
    banAuthor = false, now = new Date() } = {}) {
    if (!['published', 'rejected'].includes(decision))
      return { ok: false, status: 400, code: 'BAD_DECISION', message: 'Choose Publish or Reject.' };
    if (!isCreatorPlan(user)) return { ok: false, status: 403, code: 'CREATOR_PLAN_REQUIRED',
      message: 'Creator review queue is part of the Creator plan.' };
    const connection = await getConnection(user.id);
    if (!connection || connection.status === 'disconnected')
      return { ok: false, status: 409, code: 'NOT_CONNECTED',
        message: 'Reconnect your channel to publish or reject held comments. You can also manage them in YouTube Studio.' };
    let rows = await db.find('held_comments', { user_id: user.id, status: 'held' });
    rows = rows.filter(r => commentId ? r.comment_id === commentId
      : clusterId ? r.cluster_id === clusterId : false);
    if (!rows.length) return { ok: true, decided: 0, code: 'ALREADY_DECIDED',
      message: 'Nothing waiting on that decision — it may already be handled.' };
    if (rows.some(r => r.channel_id !== connection.channel_id))
      return { ok: false, status: 403, code: 'WRONG_CHANNEL',
        message: 'Those comments are not on your connected channel, so Read the Signals will not act on them.' };
    if (quota && (await quota.state(now)).exhausted)
      return { ok: false, status: 503, code: 'QUOTA_EXHAUSTED_LOCAL',
        message: 'Daily YouTube quota budget exhausted. Held comments stay held; decide later or in YouTube Studio.' };

    let accessToken;
    try { accessToken = await accessTokenFor(connection); }
    catch (e) {
      await pauseForTokenFailure(connection, user, e, rows[0].cluster_id, rows[0].video_id, now);
      return { ok: false, status: 502, code: e.code || 'TOKEN_REFRESH_FAILED',
        message: 'Google token problem. Reconnect your channel, then decide again. Comments stay held meanwhile.' };
    }
    let decided = 0;
    for (let i = 0; i < rows.length; i += 50) {
      const batch = rows.slice(i, i + 50);
      try {
        const result = await client.setModerationStatus(accessToken,
          batch.map(r => r.comment_id), decision,
          { banAuthor: decision === 'rejected' && !!banAuthor });
        if (quota) await quota.record(now, result.units || MODERATION_UNITS);
      } catch (e) {
        if (quota) await quota.record(now, e.units || MODERATION_UNITS).catch(() => null);
        await audit({ userId: user.id, connectionId: connection.id, channelId: connection.channel_id,
          videoId: batch[0].video_id, clusterId: batch[0].cluster_id,
          action: 'decision_failed', actor: 'creator',
          detail: { decision, code: e.code || 'YOUTUBE_API_ERROR', comments: batch.length }, now });
        return { ok: false, status: 502, code: e.code || 'YOUTUBE_API_ERROR', decided,
          message: 'YouTube did not accept that decision. Comments stay held; try again shortly or use YouTube Studio.' };
      }
      for (const row of batch) {
        await db.update('held_comments', row.id, {
          status: decision, decided_at: iso(now), updated_at: iso(now), last_error: null });
        await audit({ userId: user.id, connectionId: connection.id, channelId: row.channel_id,
          videoId: row.video_id, commentId: row.comment_id, clusterId: row.cluster_id,
          action: decision === 'published' ? 'published' : 'rejected', actor: 'creator',
          detail: { banAuthor: decision === 'rejected' && !!banAuthor }, now });
        decided++;
      }
    }
    return { ok: true, decided, code: 'DECIDED' };
  }

  async function queue(user) {
    const rows = (await db.find('held_comments', { user_id: user.id }))
      .sort((a, b) => String(b.held_at || b.created_at).localeCompare(String(a.held_at || a.created_at)));
    return rows;
  }
  async function auditLog(user, limit = 100) {
    return (await db.find('moderation_audit', { user_id: user.id }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
  }
  async function blockedWords(user, extraEntities = []) {
    const connection = await getConnection(user.id);
    const entities = [...extraEntities];
    const held = await db.find('held_comments', { user_id: user.id });
    for (const row of held) {
      const report = row.evidence_json?.report;
      entities.push({ entityKey: row.entity_key, entityLabel: report?.entityLabel || row.entity_key });
    }
    if (connection) {
      const alerts = await db.find('alerts', { user_id: user.id, channel_id: connection.channel_id });
      for (const a of alerts) entities.push({ entityKey: a.entity_key,
        entityLabel: a.evidence_json?.entityLabel || a.entity_key });
    }
    return generateBlockedWords(entities);
  }

  return { beginConnect, completeConnect, disconnect, updateSettings, handleCluster,
    processForConnection, decide, queue, auditLog, blockedWords, getConnection, client };
}

module.exports = {
  SCOPE, MODERATION_UNITS, isCreatorPlan, encryptToken, decryptToken, tokenAad,
  mockCreatorClient, realCreatorClient, creatorClientFromEnv,
  entityVariants, generateBlockedWords, createCreatorService,
};
