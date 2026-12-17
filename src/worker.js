// Read the Signals — Cloudflare Worker entry (Milestones 1–2).
// Routes: / (landing), /check (screenshot checker), /how-it-works, /terms,
// /privacy, /health, POST /api/check (Milestone 1);
// /account/login, /account/verify, /account/logout, /dashboard,
// /alerts/:id, POST /api/watchlist[/remove], POST /api/alerts/:id/feedback,
// /webhooks/youtube (PubSubHubbub) (Milestone 2).
//
// Privacy: screenshots live only in request memory. Watchlist alerts are
// private to the watching user. No checked-accounts table, no public
// flagged list, no auto-reporting anywhere in this system.

const { buildReport } = require('./engine');
const { extractFields } = require('./extraction');
const limits = require('./limits');
const { validateUpload } = require('./uploads');
const pages = require('./pages');
const dashboard = require('./dashboard');
const auth = require('./auth');
const store = require('./store');
const { createService } = require('./watchlist');
const { clientFromEnv } = require('./youtube');

const html = (body, status = 200, headers = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...headers } });
const redirect = (path, headers = {}) => new Response(null, { status: 303, headers: { location: path, ...headers } });

// Local-dev in-memory DB singleton (production uses D1 binding env.DB).
let sharedMemoryDb = null;
function createContext(env = {}, deps = null) {
  // Back-compat: Milestone 1 tests pass a rate-limit store directly.
  if (deps && typeof deps.get === 'function' && typeof deps.put === 'function') deps = { rateStore: deps };
  deps = deps || {};
  const rateStore = deps.rateStore ||
    (env.RATE_LIMIT_KV ? limits.kvStore(env.RATE_LIMIT_KV) : limits.memoryStore());
  const db = deps.db || (env.DB ? store.d1Store(env.DB)
    : (sharedMemoryDb = sharedMemoryDb || store.memoryStore()));
  let youtube = deps.youtube || null;
  let service = deps.service || null;
  const getService = () => {
    if (!service) {
      if (!youtube) youtube = clientFromEnv(env); // throws YOUTUBE_NOT_CONFIGURED without key/mock
      service = createService({ db, youtube, env });
    }
    return service;
  };
  return { env, rateStore, db, getService, now: deps.now || (() => new Date()) };
}

function deviceIdFrom(request) {
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)rts_device=([A-Za-z0-9-]{8,64})/);
  return m ? m[1] : null;
}

async function handleCheck(request, env, store_) {
  const cfg = limits.config(env);
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  let deviceId = deviceIdFrom(request);
  const setCookie = deviceId ? null
    : `rts_device=${crypto.randomUUID()}; Path=/; Max-Age=86400; SameSite=Lax; HttpOnly`;
  if (!deviceId) deviceId = setCookie.match(/rts_device=([A-Za-z0-9-]+)/)[1];
  const cookieHeaders = setCookie ? { 'set-cookie': setCookie } : {};

  const limit = await limits.checkLimits(store_, cfg, { ip, deviceId });
  if (!limit.ok) return json({ error: limit.message, code: limit.code }, limit.status, cookieHeaders);

  let form;
  try { form = await request.formData(); }
  catch { return json({ error: 'Expected a multipart form upload.', code: 'BAD_FORM' }, 400, cookieHeaders); }

  const turnstile = await limits.verifyTurnstile(cfg, form.get('cf-turnstile-response'), ip);
  if (!turnstile.ok) return json({ error: turnstile.message, code: turnstile.code }, turnstile.status, cookieHeaders);

  const platform = String(form.get('platform') || 'Not sure');
  let images;
  try {
    const profile = await validateUpload(form.get('profile'), 'Profile screenshot');
    if (!profile) return json({ error: 'A profile screenshot is required.', code: 'PROFILE_REQUIRED' }, 400, cookieHeaders);
    const about = await validateUpload(form.get('about'), 'About-panel screenshot');
    const comment = await validateUpload(form.get('comment'), 'Comment screenshot');
    images = [profile, about, comment].filter(Boolean);
  } catch (e) {
    return json({ error: e.message, code: e.code || 'UPLOAD_INVALID' }, e.status || 400, cookieHeaders);
  }

  let extraction;
  try {
    extraction = await extractFields(env, images, {
      requestedPlatform: platform,
      stubScenario: String(form.get('stubScenario') || ''),
    });
  } catch (e) {
    if (e.code === 'EXTRACTION_NOT_CONFIGURED')
      return json({ error: 'The checker is not configured yet (no vision provider). See README config section.', code: e.code }, 503, cookieHeaders);
    return json({ error: 'Could not read that screenshot. Try a sharper, full-size screenshot.', code: 'EXTRACTION_FAILED' }, 502, cookieHeaders);
  } finally {
    images = null; // bytes go out of scope; nothing was stored
  }

  const fields = extraction.fields;
  const hasProfile = fields.username || fields.counts.followers != null || fields.counts.posts != null || fields.photo.present != null;
  if (!hasProfile && !fields.comment) {
    return json({
      error: 'This doesn’t look like a profile page. Screenshot the profile itself — username, photo, and counts in frame — and try again.',
      code: 'NOT_A_PROFILE',
    }, 422, cookieHeaders);
  }

  const report = buildReport(fields);
  await limits.recordCheck(store_, cfg, { ip, deviceId });
  return json({ report, stub: extraction.stub }, 200, cookieHeaders);
}

// Same-origin check for form posts (CSRF defense alongside SameSite=Lax).
function originOk(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

async function handle(request, env = {}, deps = null) {
  const ctx = createContext(env, deps);
  const { db } = ctx;
  const now = ctx.now();
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'POST' && !originOk(request))
    return json({ error: 'Cross-origin form post refused.', code: 'BAD_ORIGIN' }, 403);

  // ---- Milestone 1 pages + checker ----
  if (request.method === 'GET') {
    if (path === '/') return html(pages.landingPage());
    if (path === '/check') return html(pages.checkPage(env.TURNSTILE_SITE_KEY || null));
    if (path === '/how-it-works') return html(pages.howItWorksPage());
    if (path === '/terms') return html(pages.termsPage());
    if (path === '/privacy') return html(pages.privacyPage());
    if (path === '/health') return json({ ok: true, service: 'read-the-signals', milestone: 2 });
  }
  if (request.method === 'POST' && path === '/api/check') return handleCheck(request, env, ctx.rateStore);

  // ---- Milestone 2: accounts ----
  if (path === '/account/login' && request.method === 'GET') {
    if (await auth.userFromRequest(db, request, now)) return redirect('/dashboard');
    return html(dashboard.loginPage({ message: url.searchParams.get('message') }));
  }
  if (path === '/account/login' && request.method === 'POST') {
    const form = await request.formData().catch(() => new FormData());
    const result = await auth.requestMagicLink(db, env, {
      email: form.get('email'), adultConfirmed: form.get('adult') === '1', now });
    if (!result.ok) return html(dashboard.loginPage({ message: result.message }), result.status);
    return html(dashboard.loginPage({
      message: result.sent ? 'Check your email for the sign-in link (works once, expires in 15 minutes).' : null,
      devLink: result.devLink || null,
    }));
  }
  if (path === '/account/verify' && request.method === 'GET') {
    const verified = await auth.verifyMagicLink(db, url.searchParams.get('token'), now);
    if (!verified) return html(dashboard.loginPage(
      { message: 'That sign-in link is expired or already used. Request a fresh one.' }), 400);
    return redirect('/dashboard', { 'set-cookie': auth.sessionCookie(verified.sessionToken) });
  }
  if (path === '/account/logout' && request.method === 'POST') {
    await auth.logout(db, request);
    return redirect('/', { 'set-cookie': auth.clearSessionCookie });
  }

  // ---- Milestone 2: PubSubHubbub webhook ----
  if (path === '/webhooks/youtube' && ['GET', 'POST'].includes(request.method)) {
    try { return await ctx.getService().handlePush(request, now); }
    catch (e) { return json({ error: e.message, code: e.code || 'WEBHOOK_ERROR' }, e.code === 'YOUTUBE_NOT_CONFIGURED' ? 503 : 500); }
  }

  // ---- Milestone 2: authenticated dashboard + watchlist ----
  const needsAuth = path === '/dashboard' || path.startsWith('/alerts/') || path.startsWith('/api/watchlist') ||
    path.startsWith('/api/alerts/');
  if (needsAuth) {
    const user = await auth.userFromRequest(db, request, now);
    if (!user) return path.startsWith('/api/')
      ? json({ error: 'Sign in first.', code: 'AUTH_REQUIRED' }, 401)
      : redirect('/account/login');

    if (path === '/dashboard' && request.method === 'GET') {
      const entries = await db.find('watchlist_entries', { user_id: user.id });
      for (const e of entries) e.channel = await db.get('watched_channels', e.channel_id) || {};
      const alerts = (await db.find('alerts', { user_id: user.id }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      let quotaState = null;
      try { quotaState = await ctx.getService().quota.state(now); } catch { /* dashboard works unconfigured */ }
      return html(dashboard.dashboardPage({
        user, entries, alerts, quotaState, message: url.searchParams.get('message') }));
    }
    const alertMatch = path.match(/^\/alerts\/([\w-]+)$/);
    if (alertMatch && request.method === 'GET') {
      const alert = await db.get('alerts', alertMatch[1]);
      if (!alert || alert.user_id !== user.id)
        return html('<h1>Not found</h1><p><a href="/dashboard">Your watchlist</a></p>', 404);
      const channel = await db.get('watched_channels', alert.channel_id);
      return html(dashboard.alertPage({ user, alert, channel }));
    }
    if (path === '/api/watchlist' && request.method === 'POST') {
      const form = await request.formData().catch(() => new FormData());
      try {
        const result = await ctx.getService().addChannel(user, form.get('channel'),
          { label: form.get('label') || null, now });
        if (!result.ok) return redirect('/dashboard?message=' + encodeURIComponent(result.message));
        return redirect('/dashboard?message=' + encodeURIComponent(
          `Now watching ${result.channel.title || result.channel.handle}. New videos' comments are monitored in their first hours.`));
      } catch (e) {
        return redirect('/dashboard?message=' + encodeURIComponent(
          e.code === 'YOUTUBE_NOT_CONFIGURED'
            ? 'Watchlist monitoring is not configured yet (no YouTube API key). See README config section.'
            : 'Could not add that channel right now. Try again shortly.'));
      }
    }
    if (path === '/api/watchlist/remove' && request.method === 'POST') {
      const form = await request.formData().catch(() => new FormData());
      await ctx.getService().removeChannel(user, String(form.get('channelId') || ''), now);
      return redirect('/dashboard?message=' + encodeURIComponent('Stopped watching that channel. Your alerts for it were deleted.'));
    }
    const feedbackMatch = path.match(/^\/api\/alerts\/([\w-]+)\/feedback$/);
    if (feedbackMatch && request.method === 'POST') {
      const form = await request.formData().catch(() => new FormData());
      const verdict = String(form.get('verdict') || 'unsure');
      if (!['useful', 'false_positive', 'unsure'].includes(verdict))
        return json({ error: 'Unknown verdict.', code: 'BAD_VERDICT' }, 400);
      await ctx.getService().dismissAlert(user, feedbackMatch[1], verdict, form.get('reason'), now);
      return redirect('/dashboard?message=' + encodeURIComponent('Thanks — feedback recorded.'));
    }
  }

  // Local-dev scheduler trigger (never enabled in production config).
  if (path === '/api/dev/tick' && request.method === 'POST' && env.ALLOW_DEV_TICK === '1') {
    const summary = await ctx.getService().tick(now);
    return json({ ok: true, summary });
  }

  return html('<h1>Not found</h1><p><a href="/">Read the Signals</a></p>', 404);
}

module.exports = { handle, createContext };
