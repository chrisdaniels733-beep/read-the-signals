// Read the Signals — account auth (Milestone 2).
//
// Email magic-link sign-in: no passwords to store or leak. Tokens are
// random, single-use, 15-minute expiry, stored only as SHA-256 hashes.
// Sessions are opaque random tokens, stored hashed, 30-day expiry,
// HttpOnly SameSite=Lax cookie.
//
// Account holder is an adult (18+); parent-facing for the kids/gaming use
// case (v2 spec §11). No children's data is requested or stored, ever.
//
// Email delivery is behind config: RESEND_API_KEY + EMAIL_FROM sends via
// Resend's API. DEV_MAGIC_LINK=1 (local dev only) returns the link in the
// response instead of emailing — never enable in production.

const TOKEN_TTL_MS = 15 * 60000;
const SESSION_TTL_MS = 30 * 86400000;
const iso = t => new Date(t).toISOString();

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '').trim());

async function requestMagicLink(db, env, { email, adultConfirmed, now = new Date(), fetchImpl = globalThis.fetch }) {
  email = String(email || '').trim().toLowerCase();
  if (!validEmail(email)) return { ok: false, status: 400, code: 'BAD_EMAIL', message: 'Enter a valid email address.' };
  if (!adultConfirmed) return { ok: false, status: 400, code: 'ADULT_CONFIRM_REQUIRED',
    message: 'Accounts are for adults (18+). Parents/guardians hold the account; alerts go to you.' };

  let user = await db.first('users', { email });
  if (!user) {
    user = await db.insert('users', {
      id: crypto.randomUUID(), email, created_at: iso(now),
      plan: 'free', sensitivity: 'balanced', adult_confirmed_at: iso(now),
    });
  }
  const token = randomToken();
  await db.insert('magic_tokens', {
    token_hash: await sha256Hex(token), user_id: user.id, email,
    created_at: iso(now), expires_at: iso(now.getTime() + TOKEN_TTL_MS), used_at: null,
  });
  const base = (env.APP_BASE_URL || 'http://localhost:8787').replace(/\/$/, '');
  const link = `${base}/account/verify?token=${encodeURIComponent(token)}`;

  if (env.RESEND_API_KEY && env.EMAIL_FROM) {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.EMAIL_FROM, to: email,
        subject: 'Your Read the Signals sign-in link',
        text: `Sign in to Read the Signals:\n\n${link}\n\nThis link works once and expires in 15 minutes. If you didn't request it, ignore this email.`,
      }),
    });
    if (!res.ok) return { ok: false, status: 502, code: 'EMAIL_FAILED', message: 'Could not send the sign-in email. Try again shortly.' };
    return { ok: true, sent: true };
  }
  if (env.DEV_MAGIC_LINK === '1') return { ok: true, sent: false, devLink: link };
  return { ok: false, status: 503, code: 'EMAIL_NOT_CONFIGURED',
    message: 'Sign-in email is not configured yet. See README config section.' };
}

async function verifyMagicLink(db, token, now = new Date()) {
  if (!token) return null;
  const row = await db.get('magic_tokens', await sha256Hex(String(token)));
  if (!row || row.used_at || new Date(row.expires_at) <= now) return null;
  await db.update('magic_tokens', row.token_hash, { used_at: iso(now) });
  const sessionToken = randomToken();
  await db.insert('sessions', {
    id: await sha256Hex(sessionToken), user_id: row.user_id,
    created_at: iso(now), expires_at: iso(now.getTime() + SESSION_TTL_MS),
  });
  return { userId: row.user_id, sessionToken };
}

function sessionCookie(token) {
  return `rts_session=${token}; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; SameSite=Lax; HttpOnly`;
}
const clearSessionCookie = 'rts_session=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly';

async function userFromRequest(db, request, now = new Date()) {
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)rts_session=([A-Za-z0-9_-]{20,})/);
  if (!m) return null;
  const session = await db.get('sessions', await sha256Hex(m[1]));
  if (!session || new Date(session.expires_at) <= now) return null;
  return db.get('users', session.user_id);
}

async function logout(db, request) {
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)rts_session=([A-Za-z0-9_-]{20,})/);
  if (m) await db.remove('sessions', await sha256Hex(m[1]));
}

module.exports = {
  TOKEN_TTL_MS, SESSION_TTL_MS, validEmail, requestMagicLink,
  verifyMagicLink, sessionCookie, clearSessionCookie, userFromRequest, logout,
};
